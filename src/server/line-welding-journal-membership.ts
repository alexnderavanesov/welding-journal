import { eq, or, sql } from 'drizzle-orm'
import { generatedDocuments, generatedDocumentWeldJoints, weldJoints } from '@/db/schema'
import type { LineProgramIdentity } from '@/lib/line-program'
import { parseWeldColumnChoiceFilter } from '@/lib/weld-column-choice-filter'
import { lockGeneratedDocumentNumberCounter, type GeneratedDocumentsTransaction } from './generated-document-number-sequence'
import { buildGoodWeldWhere } from './wdi-aggregate-sql'

/** Match the published document against the weld's current line and template rules. */
export function buildLineWeldingJournalMembership() {
  const documents = generatedDocuments
  const options = documents.journalOptions
  return sql`${documents.journalLine} is not null and ${documents.rowCount} > 0
    and lower(${documents.journalProject}) = lower(btrim(coalesce(${weldJoints.projectTitle}, '')))
    and lower(${documents.journalSubtitle}) = lower(btrim(coalesce(${weldJoints.subtitleCode}, '')))
    and lower(${documents.journalLine}) = lower(btrim(coalesce(${weldJoints.line}, '')))
    and ${weldJoints.weldDate} is not null
    and (coalesce(${options}->>'officialOnly', 'false') <> 'true'
      or lower(btrim(coalesce(${weldJoints.officiality}, ''))) <> 'неофициальный')
    and (coalesce(${options}->>'actualOnly', 'false') <> 'true'
      or lower(btrim(coalesce(${weldJoints.revisionActuality}, ''))) <> 'не актуален')
    and (coalesce(${options}->>'goodOnly', 'false') <> 'true' or (${buildGoodWeldWhere()}))`
}

/** Manual journals from earlier releases retain their original assignments.
 * The newest ID breaks ties in historical data with overlapping memberships. */
export function legacyWeldingJournalAssignments() {
  return sql`(select distinct on (${generatedDocumentWeldJoints.weldJointId})
    ${generatedDocumentWeldJoints.weldJointId}, ${generatedDocuments.title}
    from ${generatedDocuments} inner join ${generatedDocumentWeldJoints}
      on ${generatedDocumentWeldJoints.documentId} = ${generatedDocuments.id}
    where ${generatedDocuments.type} = 'weldingJournal' and ${generatedDocuments.journalProject} is null
    order by ${generatedDocumentWeldJoints.weldJointId}, ${generatedDocuments.id} desc) as legacy_jsr`
}

export const lineWeldingJournalTitle = sql<string>`coalesce(${generatedDocuments.title}, legacy_jsr.title, '')`

export function buildLineWeldingJournalColumnWhere(query: string) {
  const choices = parseWeldColumnChoiceFilter(query)?.values
  const exact = query.startsWith('=') ? query.slice(1).trim().replace(/^["']|["']$/g, '') : undefined
  const normalizedTitle = sql`lower(btrim(${lineWeldingJournalTitle}))`
  const match = choices ? sql`${normalizedTitle} in (select lower(value) from unnest(${sql.param(choices)}::text[]) as choices(value))`
    : exact !== undefined ? sql`${normalizedTitle} = lower(${exact})`
    : sql`${lineWeldingJournalTitle} ilike ${`%${query}%`}`
  return sql`${weldJoints.id} in (
    select ${weldJoints.id} from ${weldJoints}
    left join ${generatedDocuments} on ${buildLineWeldingJournalMembership()}
    left join ${legacyWeldingJournalAssignments()} on legacy_jsr.weld_joint_id = ${weldJoints.id}
    where ${match}
  )`
}

function documentLineWhere(line: LineProgramIdentity) {
  return sql`${generatedDocuments.journalLine} is not null
    and lower(${generatedDocuments.journalProject}) = lower(${line.projectTitle})
    and lower(${generatedDocuments.journalSubtitle}) = lower(${line.subtitleCode})
    and lower(${generatedDocuments.journalLine}) = lower(${line.line})`
}

/** A whole-line rename keeps its published number even if the free destination
 * name once belonged to another line. Preserve that retired document by ID. */
export async function renameLineWeldingJournal(
  tx: GeneratedDocumentsTransaction,
  previous: LineProgramIdentity,
  next: LineProgramIdentity,
) {
  await lockGeneratedDocumentNumberCounter(tx, 'weldingJournal')
  const documents = await tx.select({ id: generatedDocuments.id, source: sql<boolean>`(${documentLineWhere(previous)})` })
    .from(generatedDocuments).where(or(documentLineWhere(previous), documentLineWhere(next)))
  const source = documents.find(document => document.source)
  if (!source) return
  const target = documents.find(document => !document.source)
  const updatedAt = sql`greatest(clock_timestamp(), ${generatedDocuments.updatedAt} + interval '1 millisecond')`
  if (target) {
    await tx.update(generatedDocuments).set({ journalLine: null, rowCount: 0, wdiTotal: 0, periodFrom: null, periodTo: null, updatedAt })
      .where(eq(generatedDocuments.id, target.id))
  }
  await tx.update(generatedDocuments).set({
    journalProject: next.projectTitle, journalSubtitle: next.subtitleCode, journalLine: next.line, updatedAt,
  }).where(eq(generatedDocuments.id, source.id))
}
