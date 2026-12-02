import { and, asc, eq, gt, getTableColumns, isNotNull, sql, type SQL, type SQLWrapper } from 'drizzle-orm'
import { requireDb } from '@/db'
import { appSettings, documentTemplates, generatedDocuments, weldJoints, type GeneratedDocument } from '@/db/schema'
import { buildDocumentTemplateName, createDefaultDocumentTemplateNameConfig } from '@/lib/document-template-name'
import { getWeldingJournalTemplateOptions, normalizeDocumentTemplateConstructorConfig } from '@/lib/document-template-model'
import { WELDING_JOURNAL_DOCUMENT_MIME_TYPE } from '@/lib/document-generation'
import { resolveGeneratedDocumentNamePattern } from '@/lib/generated-document-naming'
import type { LineProgramIdentity } from '@/lib/line-program'
import { FIELD_BY_KEY, type WeldFieldKey, type WeldInput } from '@/lib/weld-fields'
import { makeUniqueDocumentNames } from '@/lib/welding-journal-document-splitting'
import { getCurrentPstoCycle } from '@/lib/tvmt-cycle'
import { compareWeldingJournalRows, ensureWeldingJournalXlsxFileName } from '@/lib/welding-journal-generation'
import { buildCurrentWdiSqlExpression } from './current-wdi-sql'
import { prepareGenerationDetails } from './document-generation-selection'
import { toTemplateSummary } from './document-templates'
import { lockGeneratedDocumentNumberSequence, type GeneratedDocumentsTransaction } from './generated-document-number-sequence'
import { invalidateDerivedCalculationCache } from './dispatcher-task-index-dirty'
import { buildGoodWeldWhere } from './wdi-aggregate-sql'
import { loadServerOtherSettings, WELD_TABLE_SELECT } from './weld-server-shared'
import { reportTextSql } from './report-filter-text-sql'
import { auditSql } from './audit-functions'
import { buildNumberArrayMatch } from './weld-request-utils'

type Tx = GeneratedDocumentsTransaction
type Rules = NonNullable<GeneratedDocument['journalOptions']>
type Publication = Pick<GeneratedDocument, 'journalLine' | 'journalProject' | 'journalSubtitle' | 'journalOptions' | 'rowCount'>
const journalType = 'weldingJournal'
const refreshKey = 'maintenance:line-welding-journals:updated-at'
const identityFields = ['projectTitle', 'subtitleCode', 'line'] as const
const trimmed = (field: SQLWrapper) => sql<string>`btrim(coalesce(${field}, ''))`
const identityKeySql = identityFields.map(field => sql`lower(${trimmed(weldJoints[field])})`)

// Use the very same collation and tuple boundaries as the database's line index.
const weldLineKey = sql<string>`array[${sql.join(identityKeySql, sql`, `)}]::text`
const documentLineKey = sql<string>`array[lower(${generatedDocuments.journalProject}),
  lower(${generatedDocuments.journalSubtitle}), lower(${generatedDocuments.journalLine})]::text`

function eligibleWelds(rules: Rules, line?: LineProgramIdentity) {
  return and(isNotNull(weldJoints.weldDate), sql`${reportTextSql(weldJoints.line)} <> ''`,
    rules.officialOnly ? sql`lower(${trimmed(weldJoints.officiality)}) <> 'неофициальный'` : undefined,
    rules.actualOnly ? sql`lower(${trimmed(weldJoints.revisionActuality)}) <> 'не актуален'` : undefined,
    rules.goodOnly ? buildGoodWeldWhere() : undefined,
    ...(line ? identityFields.map((field, i) => sql`${identityKeySql[i]} = lower(${line[field]})`) : []))
}

export async function readLineJournalRefreshState(db = requireDb()) {
  const [setting] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, refreshKey))
  return { updatedAt: setting?.value ?? null }
}

const publicationColumns = {
  journalProject: generatedDocuments.journalProject, journalSubtitle: generatedDocuments.journalSubtitle,
  journalLine: generatedDocuments.journalLine, journalOptions: generatedDocuments.journalOptions, rowCount: generatedDocuments.rowCount,
}

export async function findLineJournal(db: Pick<Tx, 'select'>, id: number) {
  const [record] = await db.select(publicationColumns).from(generatedDocuments)
    .where(and(eq(generatedDocuments.id, id), isNotNull(generatedDocuments.journalProject)))
  return record
}

function publishedLineWhere(record: Publication) {
  if (!record.journalLine || !record.rowCount || !record.journalOptions) return sql`false`
  return eligibleWelds(record.journalOptions, { projectTitle: record.journalProject!, subtitleCode: record.journalSubtitle!, line: record.journalLine })
}

export function readLineJournalMembers(tx: Tx, record: Publication, afterId: number, limit: number) {
  return tx.select({ id: weldJoints.id, projectTitle: weldJoints.projectTitle, subtitleCode: weldJoints.subtitleCode,
    line: weldJoints.line, joint: weldJoints.joint }).from(weldJoints)
    .where(and(publishedLineWhere(record), gt(weldJoints.id, afterId))).orderBy(asc(weldJoints.id)).limit(limit)
}

export async function readLineJournalRows(tx: Tx, record: Publication) {
  const welds = await tx.select(WELD_TABLE_SELECT).from(weldJoints).where(publishedLineWhere(record))
  const settings = await loadServerOtherSettings(tx)
  const rows = []
  for (let offset = 0; offset < welds.length; offset += 1000) {
    rows.push(...await prepareGenerationDetails(tx, welds.slice(offset, offset + 1000), settings))
  }
  return rows.sort(compareWeldingJournalRows)
}

type LineSummary = LineProgramIdentity & { periodFrom: string; periodTo: string; rowCount: number; wdiTotal: number }

async function reconcile(tx: Tx) {
  const sequence = await lockGeneratedDocumentNumberSequence(tx, journalType)
  const [template] = await tx.select().from(documentTemplates).where(eq(documentTemplates.id, journalType))
  const stored = template && toTemplateSummary(template)
  const { officialOnly, actualOnly, goodOnly } = getWeldingJournalTemplateOptions(stored?.options?.weldingJournal)
  const rules = { officialOnly, actualOnly, goodOnly }
  const nameConfig = stored?.constructorConfig && normalizeDocumentTemplateConstructorConfig(stored.constructorConfig, journalType).nameConfig
    || createDefaultDocumentTemplateNameConfig(journalType)
  const settings = await loadServerOtherSettings(tx)
  const where = eligibleWelds(rules)
  const fields = [...new Set(nameConfig.parts.flatMap(part =>
    part.type === 'field' && part.field && FIELD_BY_KEY.has(part.field as WeldFieldKey) &&
    part.field !== 'jsrDocument' && !identityFields.some(key => key === part.field) ? [part.field as keyof WeldInput] : []))]
  // These common naming fields can be read in the aggregate itself. Relational or
  // formatted fields below still use the full, current document projection.
  const scalarColumns = { isometry: weldJoints.isometry, joint: weldJoints.joint, weldDate: weldJoints.weldDate,
    weldingMethod: weldJoints.weldingMethod, connectionType: weldJoints.connectionType, materialGroup: weldJoints.materialGroup,
    category: weldJoints.category, groupName: weldJoints.groupName }
  const scalarFields = fields.filter((field): field is keyof typeof scalarColumns => Object.hasOwn(scalarColumns, field))
  const detailFields = fields.filter(field => !Object.hasOwn(scalarColumns, field))
  const nameValues = scalarFields.length ? sql<string[][]>`jsonb_build_array(${sql.join(scalarFields.map(field =>
    sql`array_remove(array_agg(distinct ${scalarColumns[field]}::text),null)`), sql`, `)})` : sql<string[][]>`'[]'::jsonb`
  // Aggregate in PostgreSQL. Opening the register subsequently reads only these summaries.
  const groups = await tx.select({
    lineKey: weldLineKey, nameValues,
    projectTitle: sql<string>`min(${trimmed(weldJoints.projectTitle)})`, subtitleCode: sql<string>`min(${trimmed(weldJoints.subtitleCode)})`,
    line: sql<string>`min(${trimmed(weldJoints.line)})`, periodFrom: sql<string>`min(${weldJoints.weldDate})`,
    periodTo: sql<string>`max(${weldJoints.weldDate})`, rowCount: sql<number>`count(*)::integer`,
    wdiTotal: sql<number>`coalesce(sum(${buildCurrentWdiSqlExpression(settings, weldJoints)}),0)`.mapWith(Number),
  }).from(weldJoints).where(where).groupBy(...identityKeySql).orderBy(...identityKeySql)
  const extraValues = detailFields.length ? await collectNameValues(tx, where!, settings, detailFields) : new Map<string, WeldInput[]>()
  const patterns = makeUniqueDocumentNames(groups.map(group => buildDocumentTemplateName({
    config: nameConfig, records: [group, ...scalarFields.flatMap((field, i) => group.nameValues[i].map(value => ({ [field]: value }))),
      ...(extraValues.get(group.lineKey) ?? [])],
    periodFrom: group.periodFrom, periodTo: group.periodTo, templateId: journalType,
  })))
  const previous = await tx.select({ ...getTableColumns(generatedDocuments), lineKey: documentLineKey })
    .from(generatedDocuments).where(isNotNull(generatedDocuments.journalLine))
  const byLine = new Map(previous.map(doc => [doc.lineKey, doc]))
  const now = new Date()
  const insert: (typeof generatedDocuments.$inferInsert)[] = []
  const updates: Array<LineSummary & { id: number; title: string; fileName: string }> = []
  for (const [index, group] of groups.entries()) {
    const old = byLine.get(group.lineKey)
    byLine.delete(group.lineKey)
    const documentNumber = old?.documentNumber ?? sequence.take()
    const title = resolveGeneratedDocumentNamePattern(patterns[index], { documentNumber, formedAt: old?.createdAt ?? now })
    const fileName = ensureWeldingJournalXlsxFileName(title)
    if (!old) {
      insert.push({ type: journalType, title, fileName, mimeType: WELDING_JOURNAL_DOCUMENT_MIME_TYPE,
        documentNumber, createdAt: now, updatedAt: now, journalProject: group.projectTitle, journalSubtitle: group.subtitleCode,
        journalLine: group.line, journalOptions: rules, periodFrom: group.periodFrom, periodTo: group.periodTo, rowCount: group.rowCount, wdiTotal: group.wdiTotal })
    } else if (old.title !== title || old.fileName !== fileName || old.rowCount !== group.rowCount || old.wdiTotal !== group.wdiTotal ||
      old.periodFrom !== group.periodFrom || old.periodTo !== group.periodTo || old.journalLine !== group.line ||
      old.journalProject !== group.projectTitle || old.journalSubtitle !== group.subtitleCode ||
      old.journalOptions?.officialOnly !== officialOnly || old.journalOptions?.actualOnly !== actualOnly || old.journalOptions?.goodOnly !== goodOnly) {
      const { nameValues: _values, lineKey: _key, ...summary } = group
      updates.push({ ...summary, id: old.id, title, fileName })
    }
  }
  for (let offset = 0; offset < insert.length; offset += 500) await tx.insert(generatedDocuments).values(insert.slice(offset, offset + 500))
  if (updates.length) {
    const ids = updates.map(doc => doc.id)
    await auditSql(tx, [{ table: generatedDocuments, where: buildNumberArrayMatch(generatedDocuments.id, ids) }], () => tx.execute(sql`
      update generated_documents d set title = v.title, file_name = v."fileName", journal_project = v."projectTitle",
        journal_subtitle = v."subtitleCode", journal_line = v.line, journal_options = ${JSON.stringify(rules)}::jsonb,
        period_from = v."periodFrom", period_to = v."periodTo", row_count = v."rowCount", wdi_total = v."wdiTotal",
        updated_at = greatest(clock_timestamp(), d.updated_at + interval '1 millisecond')
      from jsonb_to_recordset(${JSON.stringify(updates)}::jsonb) as v(id integer, title text, "fileName" text, "projectTitle" text,
        "subtitleCode" text, line text, "periodFrom" date, "periodTo" date, "rowCount" integer, "wdiTotal" numeric) where d.id = v.id`))
  }
  const absent = [...byLine.values()].filter(doc => doc.rowCount > 0).map(doc => doc.id)
  if (absent.length) await tx.update(generatedDocuments).set({ rowCount: 0, wdiTotal: 0, periodFrom: null, periodTo: null,
    updatedAt: sql`greatest(clock_timestamp(), updated_at + interval '1 millisecond')` }).where(buildNumberArrayMatch(generatedDocuments.id, absent))
  if (insert.length || updates.length || absent.length) await invalidateDerivedCalculationCache(tx, { preserveLineOverviews: true })
  await sequence.persist()
  const updatedAt = new Date().toISOString()
  await tx.insert(appSettings).values({ key: refreshKey, value: updatedAt })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: updatedAt, updatedAt: sql`clock_timestamp()` } })
  return { updatedAt }
}

// Detail-dependent template fields use the same projections as the downloaded document.
// Keep distinct values only. A journal's own generated title cannot be an input to itself.
async function collectNameValues(tx: Tx, where: SQL, settings: Awaited<ReturnType<typeof loadServerOtherSettings>>, fields: (keyof WeldInput)[]) {
  const byLine = new Map<string, Map<keyof WeldInput, Set<string>>>()
  let after = 0
  for (;;) {
    const batch = await tx.select({ ...WELD_TABLE_SELECT, lineKey: weldLineKey }).from(weldJoints)
      .where(and(where, gt(weldJoints.id, after))).orderBy(asc(weldJoints.id)).limit(1000)
    if (!batch.length) break
    const keys = new Map(batch.map(row => [row.id, row.lineKey]))
    for (const row of await prepareGenerationDetails(tx, batch, settings)) {
      const key = keys.get(row.id)!
      let values = byLine.get(key)
      if (!values) byLine.set(key, values = new Map())
      const cycle = getCurrentPstoCycle(row)
      for (const field of fields) {
        const value = cycle && field !== 'id' && Object.hasOwn(cycle, field) ? cycle[field as keyof typeof cycle] : row[field]
        if (value == null || value === '') continue
        let distinct = values.get(field)
        if (!distinct) values.set(field, distinct = new Set())
        distinct.add(String(value))
      }
    }
    after = batch[batch.length - 1].id
    if (batch.length < 1000) break
  }
  return new Map([...byLine].map(([key, values]) => [key, [...values].flatMap(([field, distinct]) =>
    [...distinct].map(value => ({ [field]: value }) as WeldInput))]))
}

export async function reconcileLineWeldingJournals() {
  for (let attempt = 0; ; attempt++) {
    try {
      return await requireDb().transaction(reconcile, { isolationLevel: 'repeatable read' })
    } catch (error) {
      // A concurrent refresh/line rename can finish after this snapshot was taken.
      const cause = error as { cause?: { code?: string }; code?: string }
      if (attempt >= 2 || !['40001', '23505'].includes(cause?.cause?.code ?? cause?.code ?? '')) throw error
    }
  }
}

export async function refreshScheduledLineWeldingJournals() {
  const { isDatabaseReleaseReady } = await import('./release-readiness')
  if (await isDatabaseReleaseReady(requireDb())) await reconcileLineWeldingJournals()
}
