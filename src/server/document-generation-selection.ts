import { createHash } from 'node:crypto'
import { and, asc, eq, gte, isNotNull, lte, type SQL } from 'drizzle-orm'
import { requireDb } from '@/db'
import { documentTemplates, weldJoints } from '@/db/schema'
import type { WeldRow } from '@/lib/dispatcher-types'
import { createDefaultDocumentTemplateNameConfig } from '@/lib/document-template-name'
import { getWeldingJournalTemplateOptions, normalizeDocumentTemplateConstructorConfig } from '@/lib/document-template-model'
import { isManualGeneratedDocumentType } from '@/lib/generated-document-types'
import { FIELD_BY_KEY, type WeldFieldKey } from '@/lib/weld-fields'
import { buildWeldingJournalGenerationPlan, compareWeldingJournalRows, prepareWeldingJournalDocumentRows } from '@/lib/welding-journal-generation'
import { WorkflowConflictError } from '@/lib/workflow-conflict'
import { requireIdentity } from './access-context'
import { redactOperationResult } from './access-response'
import { attachGeneratedDocumentFields } from './generated-document-row-fields'
import { attachPreHeatTreatmentControlRelations, attachPstoRepeatCycleRelations } from './heat-treatment-control-relations'
import { reportTextSql } from './report-filter-text-sql'
import type { DocumentGenerationSelection } from './weld-contracts'
import { attachDuplicateControlsToPage, getUniqueSortedTexts, normalizeDocumentGenerationDataRequest } from './weld-read'
import { buildNumberArrayMatch, buildTextArrayMatch, compactWeldRowsForTransport } from './weld-request-utils'
import { applyCurrentSystemWdi, loadServerOtherSettings, WELD_TABLE_SELECT } from './weld-server-shared'
import type { GeneratedDocumentsTransaction } from './generated-document-number-sequence'

type Reader = Pick<GeneratedDocumentsTransaction, 'select'>
const selectionColumns = {
  id: weldJoints.id, rowVersion: WELD_TABLE_SELECT.rowVersion, weldDate: weldJoints.weldDate,
  projectTitle: weldJoints.projectTitle, subtitleCode: weldJoints.subtitleCode, line: weldJoints.line, joint: weldJoints.joint,
  officiality: weldJoints.officiality, revisionActuality: weldJoints.revisionActuality,
  connectionType: weldJoints.connectionType, d1: weldJoints.d1, d2: weldJoints.d2, t1: weldJoints.t1, t2: weldJoints.t2, wdi: weldJoints.wdi,
}

export async function loadDocumentGenerationScopeOptions() {
  const db = requireDb()
  const values = async (column: typeof weldJoints.line | typeof weldJoints.projectTitle | typeof weldJoints.subtitleCode) => {
    const rows = await db.selectDistinct({ value: column }).from(weldJoints)
    return getUniqueSortedTexts(rows.map(row => row.value))
  }
  const [projects, subtitles, lines] = await Promise.all([values(weldJoints.projectTitle), values(weldJoints.subtitleCode), values(weldJoints.line)])
  return { projects, subtitles, lines }
}

export async function loadGenerationDetails(db: Reader, ids: number[], settings: Awaited<ReturnType<typeof loadServerOtherSettings>>, checkGoodOnly = false) {
  if (!ids.length) return []
  const rows = await db.select(WELD_TABLE_SELECT).from(weldJoints).where(buildNumberArrayMatch(weldJoints.id, ids))
  return prepareGenerationDetails(db, rows, settings, checkGoodOnly)
}

export async function prepareGenerationDetails(db: Reader, rows: WeldRow[], settings: Awaited<ReturnType<typeof loadServerOtherSettings>>, checkGoodOnly = false) {
  const withPre = await attachPreHeatTreatmentControlRelations(applyCurrentSystemWdi(rows, settings), db)
  const withCycles = await attachPstoRepeatCycleRelations(withPre, db)
  // A rejected duplicate affects eligibility. Manual template fields and
  // name components use the weld's own values and current PSTO cycle.
  const controls = checkGoodOnly ? await attachDuplicateControlsToPage(withCycles, db) : withCycles
  return compactWeldRowsForTransport(await attachGeneratedDocumentFields(controls, db))
}

export function generationConflict() {
  return new WorkflowConflictError('DOCUMENT_PREVIEW_CHANGED', 'Состав документа изменился после предпросмотра. Обновите состав и повторите формирование.')
}

export async function readDocumentGenerationSelection(db: Reader, input: DocumentGenerationSelection, preview: boolean) {
  if (!isManualGeneratedDocumentType(input?.type)) throw new Error('Неизвестный тип документа.')
  const identity = await requireIdentity()
  const project = (rows: WeldRow[]) => redactOperationResult(identity, 'weld-read-api.ts', 'getDocumentGenerationData', rows)
  const { periodFrom, periodTo, projects, subtitles, lines } = normalizeDocumentGenerationDataRequest(input)
  const [template] = await db.select().from(documentTemplates).where(eq(documentTemplates.id, input.type)).limit(1)
  const templateVersion = template?.updatedAt.toISOString()
  if (input.templateVersion !== undefined && (templateVersion ?? null) !== input.templateVersion) {
    throw new WorkflowConflictError('DOCUMENT_SETTINGS_CHANGED', 'Шаблон изменился. Повторите загрузку, чтобы проверить новые параметры и состав документа.')
  }
  // A completed file read supplies its version. A missing or unreadable file
  // uses the built-in form, as in the document editor.
  const stored = template && input.templateVersion ? (await import('./document-templates')).toTemplateSummary(template) : null
  const options = getWeldingJournalTemplateOptions(stored?.options?.[input.type])
  const config = stored?.constructorConfig && normalizeDocumentTemplateConstructorConfig(stored.constructorConfig, input.type)
  const nameConfig = config?.nameConfig ?? createDefaultDocumentTemplateNameConfig(input.type)
  const nameFields = nameConfig.parts.flatMap(part =>
    part.type === 'field' && part.field && FIELD_BY_KEY.has(part.field as WeldFieldKey) ? [part.field as keyof WeldRow] : [])
  const needsDetails = options.goodOnly || nameFields.some(field => !Object.hasOwn(selectionColumns, field))
  const conditions: SQL[] = [isNotNull(weldJoints.weldDate)]
  if (periodFrom) conditions.push(gte(weldJoints.weldDate, periodFrom))
  if (periodTo) conditions.push(lte(weldJoints.weldDate, periodTo))
  if (projects.length) conditions.push(buildTextArrayMatch(reportTextSql(weldJoints.projectTitle), projects))
  if (subtitles.length) conditions.push(buildTextArrayMatch(reportTextSql(weldJoints.subtitleCode), subtitles))
  if (lines.length) conditions.push(buildTextArrayMatch(reportTextSql(weldJoints.line), lines))

  const settings = await loadServerOtherSettings(db)
  const candidates = await db.select(selectionColumns).from(weldJoints).where(and(...conditions)).orderBy(asc(weldJoints.id))
  const prepare = (sourceRows: WeldRow[]) => prepareWeldingJournalDocumentRows({
    sourceRows, contextRows: sourceRows, periodFrom, periodTo, options,
  })
  let rows: WeldRow[]
  if (needsDetails) {
    // Good-only depends on the control relations. Only welded rows are candidates,
    // so the same-name context (which changes a waiting-for-welding label) cannot affect membership.
    rows = []
    for (let offset = 0; offset < candidates.length; offset += 1000) {
      const ids = candidates.slice(offset, offset + 1000).map(row => row.id)
      const batch = prepare(project(await loadGenerationDetails(db, ids, settings, options.goodOnly)))
      for (const row of batch) {
        const compact = { id: row.id, rowVersion: row.rowVersion, weldDate: row.weldDate, joint: row.joint,
          projectTitle: row.projectTitle, subtitleCode: row.subtitleCode, line: row.line, wdi: row.wdi }
        rows.push(Object.assign(compact, Object.fromEntries(nameFields.map(field => [field, row[field]]))) as WeldRow)
      }
    }
    rows.sort(compareWeldingJournalRows)
  } else {
    rows = prepare(project(applyCurrentSystemWdi(candidates, settings) as WeldRow[]))
  }
  const plan = buildWeldingJournalGenerationPlan({ type: input.type, documentLabel: input.documentLabel, rows, options, nameConfig, periodFrom, periodTo })
  const hash = createHash('sha256')
  hash.update(templateVersion ?? '')
  for (const [index, group] of plan.groups.entries()) {
    hash.update(JSON.stringify(plan.titles[index]))
    for (const row of group) hash.update(`/${row.id}:${row.rowVersion}:${row.wdi ?? ''}`)
  }
  const firstIds = preview ? rows.slice(0, 3).map(row => row.id) : []
  const detailById = new Map(project(await loadGenerationDetails(db, firstIds, settings)).map(row => [row.id, row]))
  const result = { rows: firstIds.map(id => detailById.get(id)!), totalRows: rows.length, groupCount: plan.groups.length,
    wdiTotal: rows.reduce((sum, row) => sum + (Number(row.wdi) || 0), 0), firstTitle: plan.titles[0] ?? '', revision: hash.digest('hex') }
  return { plan, result, settings }
}

export async function previewDocumentGeneration(data: DocumentGenerationSelection) {
  return requireDb().transaction(async tx => (await readDocumentGenerationSelection(tx, data, true)).result,
    { isolationLevel: 'repeatable read', accessMode: 'read only' })
}
