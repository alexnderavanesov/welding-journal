import type { AuditFieldChange } from '@/lib/audit-value'
import { sql } from 'drizzle-orm'
import { boolean, check, date, index, integer, jsonb, numeric, pgTable, primaryKey, serial, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'
import type { DocumentSpecialists, SpecialistKind, SpecialistMethod, SpecialistCertificate } from '@/lib/document-specialists'
import { DISPATCHER_SCOPE_WHITESPACE_SQL } from '@/lib/dispatcher-scope-normalization'
import { indexedJointName, naturalJointOrder } from './journal-order'
import type { AccountRole, Permission } from '@/lib/access-permissions'

// Better Auth 1.7: model aliases are provided by the adapter; existing business
// identities (welders/specialists) deliberately do not reference login accounts.
export const authUsers = pgTable('auth_users', {
  id: text('id').primaryKey(), name: text('name').notNull(), email: text('email').notNull(),
  emailVerified: boolean('email_verified').default(false).notNull(), image: text('image'),
  title: text('title').default('').notNull(), role: text('role').$type<AccountRole>().default('user').notNull(),
  permissions: jsonb('permissions').$type<Permission[]>().default([]).notNull(),
  revision: integer('revision').default(1).notNull(),
  status: text('status').$type<'pending' | 'active'>().default('pending').notNull(),
  tokenGeneration: integer('token_generation').default(0).notNull(),
  linkExpiresAt: timestamp('link_expires_at', { withTimezone: true }),
  lastActiveAt: timestamp('last_active_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, table => [uniqueIndex('auth_users_email_idx').on(sql`lower(${table.email})`),
  check('auth_users_role_check', sql`${table.role} in ('owner','admin','user')`),
  check('auth_users_status_check', sql`${table.status} in ('pending','active')`)])

export const authOwner = pgTable('auth_owner', {
  singleton: integer('singleton').primaryKey().default(1),
  userId: text('user_id').notNull().unique().references(() => authUsers.id, { onDelete: 'restrict' }),
}, table => [check('auth_owner_singleton_check', sql`${table.singleton} = 1`)])

export const authSessions = pgTable('auth_sessions', {
  id: text('id').primaryKey(), token: text('token').notNull().unique(),
  userId: text('user_id').notNull().references(() => authUsers.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  ipAddress: text('ip_address'), userAgent: text('user_agent'),
  lastActiveAt: timestamp('last_active_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, table => [index('auth_sessions_user_idx').on(table.userId)])

export const authAccounts = pgTable('auth_accounts', {
  id: text('id').primaryKey(), accountId: text('account_id').notNull(), providerId: text('provider_id').notNull(),
  userId: text('user_id').notNull().references(() => authUsers.id, { onDelete: 'cascade' }),
  password: text('password'), accessToken: text('access_token'), refreshToken: text('refresh_token'), idToken: text('id_token'),
  accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
  refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }), scope: text('scope'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, table => [index('auth_accounts_user_idx').on(table.userId), uniqueIndex('auth_accounts_provider_idx').on(table.providerId, table.accountId)])

export const authVerifications = pgTable('auth_verifications', {
  id: text('id').primaryKey(), identifier: text('identifier').notNull(), value: text('value').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, table => [index('auth_verifications_identifier_idx').on(table.identifier)])

export const authRateLimits = pgTable('auth_rate_limits', {
  id: text('id').primaryKey(), key: text('key').notNull().unique(), count: integer('count').notNull(),
  lastRequest: numeric('last_request', { precision: 20, scale: 0, mode: 'number' }).notNull(),
})

// No user/joint FK: deleting an account or a joint never deletes its history.
export const auditOperations = pgTable('audit_operations', {
  id: text('id').primaryKey(), actorId: text('actor_id'), actorName: text('actor_name').notNull(),
  action: text('action').notNull(), area: text('area').notNull(), source: text('source').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, table => [index('audit_operations_time_idx').on(table.createdAt, table.id),
  index('audit_operations_actor_time_idx').on(table.actorId, table.createdAt, table.id),
  index('audit_operations_action_time_idx').on(table.action, table.createdAt, table.id)])
export const auditChanges = pgTable('audit_changes', {
  id: serial('id').primaryKey(), operationId: text('operation_id').notNull().references(() => auditOperations.id, { onDelete: 'restrict' }),
  entity: text('entity').notNull(), entityId: text('entity_id').notNull(), label: text('label').notNull(),
  jointId: integer('joint_id'), area: text('area').notNull(),
  kind: text('kind').$type<'create' | 'update' | 'delete'>().notNull(),
  changes: jsonb('changes').$type<Record<string, AuditFieldChange>>().notNull(),
}, table => [index('audit_changes_operation_idx').on(table.operationId, table.id),
  index('audit_changes_joint_idx').on(table.jointId, table.id),
  index('audit_changes_entity_idx').on(table.entity, table.entityId, table.id)])

export const specialists = pgTable('specialists', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  kind: text('kind').$type<SpecialistKind>().notNull(),
  certificate: text('certificate').notNull(),
  certificates: jsonb('certificates').$type<SpecialistCertificate[]>(),
  stamp: text('stamp').default('').notNull(),
  methods: text('methods').array().$type<SpecialistMethod[]>().notNull(),
  revision: integer('revision').default(1).notNull(),
  archived: boolean('archived').default(false).notNull(),
}, table => [
  index('specialists_name_idx').on(table.name, table.id),
  index('specialists_archive_name_idx').on(table.archived, table.name, table.id),
  check('specialists_kind_check', sql`${table.kind} in ('inspector', 'thermist')`),
  check('specialists_name_check', sql`btrim(${table.name}) <> ''`),
  check('specialists_certificate_check', sql`btrim(${table.certificate}) <> ''`),
])

const numericNumber = (name: string) => numeric(name, { precision: 12, scale: 3, mode: 'number' })

// Journal-wide registry. The existing weld text remains the document designation;
// creating a registry entry must never assign or rewrite a joint automatically.
export const technologyCards = pgTable('technology_cards', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  weldingMethods: text('welding_methods').array().notNull(),
  connectionType: text('connection_type').notNull(),
  materialGroups: text('material_groups').array().notNull(),
  diameterFrom: numericNumber('diameter_from').notNull(),
  diameterTo: numericNumber('diameter_to').notNull(),
  thicknessFrom: numericNumber('thickness_from').notNull(),
  thicknessTo: numericNumber('thickness_to').notNull(),
  psto: text('psto').$type<'required' | 'not-required' | 'any'>().notNull(),
  weldingElectrodes: text('welding_electrodes'),
  weldingElectrodesCertificateNumber: text('welding_electrodes_certificate_number'),
  fillerWire: text('filler_wire'),
  fillerWireCertificateNumber: text('filler_wire_certificate_number'),
  shieldingGas: text('shielding_gas'),
  shieldingGasCertificateNumber: text('shielding_gas_certificate_number'),
  archived: boolean('archived').default(false).notNull(),
  revision: integer('revision').default(1).notNull(),
  firstUsedAt: timestamp('first_used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, table => [
  uniqueIndex('technology_cards_name_idx').on(table.name),
  check('technology_cards_name_required', sql`${table.name} = btrim(${table.name}) and ${table.name} <> ''`),
  check('technology_cards_methods_required', sql`cardinality(${table.weldingMethods}) between 1 and 2 and array_position(${table.weldingMethods}, null) is null and array_position(${table.weldingMethods}, '') is null`),
  check('technology_cards_connection_required', sql`btrim(${table.connectionType}) <> ''`),
  check('technology_cards_groups_count', sql`cardinality(${table.materialGroups}) between 1 and 2 and array_position(${table.materialGroups}, null) is null and array_position(${table.materialGroups}, '') is null and (cardinality(${table.materialGroups}) = 1 or ${table.materialGroups}[1] <> ${table.materialGroups}[2])`),
  check('technology_cards_diameter_range', sql`${table.diameterFrom} > 0 and ${table.diameterTo} >= ${table.diameterFrom}`),
  check('technology_cards_thickness_range', sql`${table.thicknessFrom} > 0 and ${table.thicknessTo} >= ${table.thicknessFrom}`),
  check('technology_cards_psto_value', sql`${table.psto} in ('required', 'not-required', 'any')`),
  check('technology_cards_revision_positive', sql`${table.revision} > 0`),
])

export type TechnologyCard = typeof technologyCards.$inferSelect

// Exact historical designations keep old text-only joints attached to the same
// card after a rename. They cannot silently become another card's identifier.
export const technologyCardNames = pgTable('technology_card_names', {
  name: text('name').primaryKey(),
  technologyCardId: integer('technology_card_id').notNull().references(() => technologyCards.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, table => [
  index('technology_card_names_card_idx').on(table.technologyCardId),
  check('technology_card_names_name_required', sql`${table.name} = btrim(${table.name}) and ${table.name} <> ''`),
])

export const linePrograms = pgTable('line_programs', {
  id: serial('id').primaryKey(),
  projectTitle: text('project_title').notNull().default(''),
  subtitleCode: text('subtitle_code').notNull().default(''),
  line: text('line').notNull(),
  category: text('category'),
  groupName: text('group_name'),
  weldControlPercent: numericNumber('weld_control_percent'),
  pvkControlPercent: numericNumber('pvk_control_percent'),
  // Null means live inheritance from the corresponding ordinary line percentage.
  supportUzkControlPercent: numericNumber('support_uzk_control_percent'),
  supportPvkControlPercent: numericNumber('support_pvk_control_percent'),
  configurationIssue: text('configuration_issue'),
  // Null only for legacy lines, until their first explicit PSTO program decision.
  pstoAssignment: text('psto_assignment').$type<'assigned' | 'unassigned' | 'cancelled'>(),
  pstoCancellationDate: date('psto_cancellation_date'),
  pstoCancellationBasis: text('psto_cancellation_basis'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex('line_programs_identity_idx').on(
    sql`lower(btrim(${table.projectTitle}))`,
    sql`lower(btrim(${table.subtitleCode}))`,
    sql`lower(btrim(${table.line}))`,
  ),
  check('line_programs_line_required', sql`btrim(${table.line}) <> ''`),
  check('line_programs_psto_assignment_check', sql`${table.pstoAssignment} in ('assigned', 'unassigned', 'cancelled')`),
  check('line_programs_percent_range', sql`${table.weldControlPercent} between 0 and 100`),
  check('line_programs_pvk_range', sql`${table.pvkControlPercent} between 0 and 100`),
  check('line_programs_support_uzk_range', sql`${table.supportUzkControlPercent} between 0.5 and 100`),
  check('line_programs_support_pvk_range', sql`${table.supportPvkControlPercent} between 0.5 and 100`),
  check('line_programs_pvk_limit', sql`${table.weldControlPercent} is null or ${table.pvkControlPercent} is null or
    (${table.weldControlPercent} = 100 and ${table.pvkControlPercent} >= 1) or
    (${table.weldControlPercent} < 100 and ${table.pvkControlPercent} <= ${table.weldControlPercent})`),
])

export type LineProgram = typeof linePrograms.$inferSelect

// Only active exceptions are used and written. Closure columns remain for the
// already-applied 0050 schema; legacy closed decisions are ignored, never revived.
export const pstoChainExceptions = pgTable('psto_chain_exceptions', {
  id: serial('id').primaryKey(),
  lineProgramId: integer('line_program_id').notNull().references(() => linePrograms.id, { onDelete: 'restrict' }),
  rootJoint: text('root_joint').notNull(),
  required: boolean('required').notNull(),
  basis: text('basis').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  closeReason: text('close_reason'),
}, table => [
  uniqueIndex('psto_chain_exceptions_active_idx').on(table.lineProgramId, table.rootJoint).where(sql`${table.closedAt} is null`),
  index('psto_chain_exceptions_history_idx').on(table.lineProgramId, table.createdAt, table.id),
  check('psto_chain_exceptions_root_check', sql`${table.rootJoint} = lower(btrim(${table.rootJoint})) and ${table.rootJoint} <> ''`),
  check('psto_chain_exceptions_basis_check', sql`btrim(${table.basis}) <> ''`),
  check('psto_chain_exceptions_closure_check', sql`(${table.closedAt} is null) = (${table.closeReason} is null)`),
])

// Transition recovery data is isolated from settings and all ordinary read paths.
export const lineProgramTransitionBackups = pgTable('line_program_transition_backups', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})

export const weldJoints = pgTable(
  'weld_joints',
  {
    id: serial('id').primaryKey(),
    weldDate: date('weld_date'),
    projectTitle: text('project_title'),
    subtitleCode: text('subtitle_code'),
    line: text('line'),
    groupName: text('group_name'),
    category: text('category'),
    pstoRequired: text('psto_required'),
    pstoControlBasis: text('psto_control_basis'),
    pstoExceptionBasis: text('psto_exception_basis'),
    pstoCancellationDate: date('psto_cancellation_date'),
    preHeatTreatmentLnkExempt: boolean('pre_heat_treatment_lnk_exempt').default(false).notNull(),
    // Null identifies a legacy row whose individual choice has not been initialized.
    preHeatTreatmentRequired: boolean('pre_heat_treatment_required'),
    weldControlPercent: numericNumber('weld_control_percent'),
    lineProgramId: integer('line_program_id').references(() => linePrograms.id, { onDelete: 'restrict' }),
    pvkControlPercent: numericNumber('pvk_control_percent'),
    layeredControlAssigned: boolean('layered_control_assigned').default(false).notNull(),
    isometry: text('isometry'),
    sheet: numericNumber('sheet'),
    revisionNumber: numericNumber('revision_number'),
    joint: text('joint'),
    spool: text('spool'),
    spoolId: text('spool_id'),
    officiality: text('officiality'),
    revisionActuality: text('revision_actuality'),
    orderCode1: text('order_code_1'),
    orderCode2: text('order_code_2'),
    materialUniqueNumber1: text('material_unique_number_1'),
    materialUniqueNumber2: text('material_unique_number_2'),
    element1: text('element_1'),
    element2: text('element_2'),
    materialId1: text('material_id_1'),
    materialId2: text('material_id_2'),
    material1: text('material_1'),
    material2: text('material_2'),
    materialFullName1: text('material_full_name_1'),
    materialFullName2: text('material_full_name_2'),
    materialNormativeDocument1: text('material_normative_document_1'),
    materialNormativeDocument2: text('material_normative_document_2'),
    materialCertificateNumber1: text('material_certificate_number_1'),
    materialCertificateNumber2: text('material_certificate_number_2'),
    elementLength1: numericNumber('element_length_1'),
    elementLength2: numericNumber('element_length_2'),
    weldingMethod: text('welding_method'),
    connectionType: text('connection_type'),
    materialGroup: text('material_group'),
    d1: numericNumber('d1'),
    d2: numericNumber('d2'),
    t1: numericNumber('t1'),
    t2: numericNumber('t2'),
    // No scale: keep the entered seam length instead of rounding to three decimals.
    weldLength: numeric('weld_length'),
    wdi: numericNumber('wdi'),
    responsible: text('responsible'),
    technologyCardNumber: text('technology_card_number'),
    weldingElectrodes: text('welding_electrodes'),
    weldingElectrodesCertificateNumber: text('welding_electrodes_certificate_number'),
    fillerWire: text('filler_wire'),
    fillerWireCertificateNumber: text('filler_wire_certificate_number'),
    shieldingGas: text('shielding_gas'),
    shieldingGasCertificateNumber: text('shielding_gas_certificate_number'),
    stamp1K: text('stamp_1_k'),
    stamp1Z: text('stamp_1_z'),
    stamp1KFact: text('stamp_1_k_fact'),
    stamp1ZFact: text('stamp_1_z_fact'),
    hasVik: text('has_vik'),
    hasRk: text('has_rk'),
    hasPvk: text('has_pvk'),
    hasUzk: text('has_uzk'),
    hasTvmt: text('has_tvmt'),
    vikControlBasis: text('vik_control_basis'),
    rkControlBasis: text('rk_control_basis'),
    uzkControlBasis: text('uzk_control_basis'),
    pvkControlBasis: text('pvk_control_basis'),
    tvmtControlBasis: text('tvmt_control_basis'),
    vikRequest: text('vik_request'),
    vikRequestDate: date('vik_request_date'),
    rkRequest: text('rk_request'),
    rkRequestDate: date('rk_request_date'),
    pvkRequest: text('pvk_request'),
    pvkRequestDate: date('pvk_request_date'),
    uzkRequest: text('uzk_request'),
    uzkRequestDate: date('uzk_request_date'),
    pstoRequest: text('psto_request'),
    pstoRequestDate: date('psto_request_date'),
    tvmtRequest: text('tvmt_request'),
    tvmtRequestDate: date('tvmt_request_date'),
    pstoDate: date('psto_date'),
    heatTreatmentDiagram: text('heat_treatment_diagram'),
    pstoResult: text('psto_result'),
    pstoNote: text('psto_note'),
    vikResult: text('vik_result'),
    rkResult: text('rk_result'),
    pvkResult: text('pvk_result'),
    uzkResult: text('uzk_result'),
    tvmtResult: text('tvmt_result'),
    vikConclusionDate: date('vik_conclusion_date'),
    vikConclusion: text('vik_conclusion'),
    vikDefectDescription: text('vik_defect_description'),
    rkConclusionDate: date('rk_conclusion_date'),
    rkConclusion: text('rk_conclusion'),
    pvkConclusionDate: date('pvk_conclusion_date'),
    pvkConclusion: text('pvk_conclusion'),
    pvkDefectDescription: text('pvk_defect_description'),
    uzkConclusionDate: date('uzk_conclusion_date'),
    uzkConclusion: text('uzk_conclusion'),
    uzkDefectDescription: text('uzk_defect_description'),
    tvmtConclusionDate: date('tvmt_conclusion_date'),
    tvmtConclusion: text('tvmt_conclusion'),
    lnkDefectDescription: text('lnk_defect_description'),
    rkExposureConfirmedDiameter: numericNumber('rk_exposure_confirmed_diameter'),
    lnkNote: text('lnk_note'),
    weldingJournalNote: text('welding_journal_note'),
    finalStatus: text('final_status'),
    testTypes: text('test_types'),
    testContour: text('test_contour'),
    testDate: date('test_date'),
    piDate: date('pi_date'),
    pstoCreatedAt: timestamp('psto_created_at', { withTimezone: true }),
    pstoUpdatedAt: timestamp('psto_updated_at', { withTimezone: true }),
    lnkCreatedAt: timestamp('lnk_created_at', { withTimezone: true }),
    lnkUpdatedAt: timestamp('lnk_updated_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    weldingUpdatedAt: timestamp('welding_updated_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('weld_joints_weld_date_idx').on(table.weldDate),
    index('weld_joints_project_title_idx').on(table.projectTitle),
    index('weld_joints_subtitle_code_idx').on(table.subtitleCode),
    index('weld_joints_line_idx').on(table.line),
    index('weld_joints_line_program_idx').on(table.lineProgramId),
    index('weld_joints_joint_idx').on(table.joint),
    index('weld_joints_joint_choice_idx').on(sql`lower(trim(coalesce(${table.joint}::text, '')))`),
    index('weld_joints_compact_joint_idx').on(sql`lower(translate(coalesce(${table.joint}, ''), ${sql.raw(DISPATCHER_SCOPE_WHITESPACE_SQL)}, ''))`),
    index('weld_joints_natural_joint_asc_idx').on(...naturalJointOrder(table.joint, 'asc'), table.line, table.joint, table.id).where(indexedJointName(table.joint, table.line)),
    index('weld_joints_natural_joint_desc_idx').on(...naturalJointOrder(table.joint, 'desc'), table.line, table.joint, table.id).where(indexedJointName(table.joint, table.line)),
    index('weld_joints_technology_card_name_idx').on(sql`btrim(${table.technologyCardNumber})`),
    index('weld_joints_final_status_idx').on(table.finalStatus),
    index('weld_joints_psto_required_idx').on(table.pstoRequired),
    index('weld_joints_line_joint_idx').on(table.line, table.joint),
    index('weld_joints_normalized_line_identity_idx').on(
      sql`lower(btrim(coalesce(${table.projectTitle}, '')))`,
      sql`lower(btrim(coalesce(${table.subtitleCode}, '')))`,
      sql`lower(btrim(coalesce(${table.line}, '')))`,
    ),
    index('weld_joints_compact_line_identity_idx').on(
      sql`lower(translate(coalesce(${table.projectTitle}, ''), ${sql.raw(DISPATCHER_SCOPE_WHITESPACE_SQL)}, ''))`,
      sql`lower(translate(coalesce(${table.subtitleCode}, ''), ${sql.raw(DISPATCHER_SCOPE_WHITESPACE_SQL)}, ''))`,
      sql`lower(translate(coalesce(${table.line}, ''), ${sql.raw(DISPATCHER_SCOPE_WHITESPACE_SQL)}, ''))`,
    ),
    index('weld_joints_journal_order_idx').on(
      table.createdAt.desc().nullsLast(),
      table.weldDate.desc().nullsLast(),
      table.line.asc(),
      table.joint.asc(),
    ),
    index('weld_joints_lnk_order_idx').on(
      table.lnkCreatedAt.desc().nullsLast(),
      table.line.asc(),
      table.spool.asc(),
      table.joint.asc(),
    ),
    index('weld_joints_psto_order_idx').on(
      table.pstoCreatedAt.desc().nullsLast(),
      table.line.asc(),
      table.spool.asc(),
      table.joint.asc(),
    ),
  ],
)

export type WeldJoint = typeof weldJoints.$inferSelect
export type NewWeldJoint = typeof weldJoints.$inferInsert

export const workClosures = pgTable('work_closures', {
  weldJointId: integer('weld_joint_id').notNull().references(() => weldJoints.id, { onDelete: 'cascade' }),
  workType: text('work_type').notNull(),
  rateCode: text('rate_code').notNull().default(''),
  actNumber: text('act_number').notNull().default(''),
}, table => [
  primaryKey({ columns: [table.weldJointId, table.workType] }),
  index('work_closures_rate_idx').on(table.rateCode, table.weldJointId),
  index('work_closures_act_idx').on(table.actNumber, table.weldJointId),
])

// A scheme survives deletion of its line. The original registry ID is never
// reused by name; last titles are captured before an explicit line deletion.
export const lineSchemeBundles = pgTable('line_scheme_bundles', {
  id: serial('id').primaryKey(),
  lineProgramId: integer('line_program_id').notNull().unique(),
  projectTitle: text('project_title').notNull(), subtitleCode: text('subtitle_code').notNull(), line: text('line').notNull(),
  activeRevisionId: text('active_revision_id'), version: integer('version').default(1).notNull(),
  lockUserId: text('lock_user_id'), lockName: text('lock_name'), lockToken: text('lock_token'),
  lockExpiresAt: timestamp('lock_expires_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})

// Durable file lifecycle: staging -> ready -> deleting. Failed/abandoned
// uploads and deletes can be retried without walking every stored revision.
export const lineSchemeFiles = pgTable('line_scheme_files', {
  key: text('key').primaryKey(), state: text('state').$type<'staging' | 'ready' | 'deleting'>().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, table => [index('line_scheme_files_cleanup_idx').on(table.state, table.expiresAt),
  check('line_scheme_files_state_check', sql`${table.state} in ('staging','ready','deleting')`)])

export const lineSchemeRevisions = pgTable('line_scheme_revisions', {
  id: text('id').primaryKey(), bundleId: integer('bundle_id').notNull().references(() => lineSchemeBundles.id, { onDelete: 'cascade' }),
  changeNumber: text('change_number'),
  fileKey: text('file_key').notNull().unique().references(() => lineSchemeFiles.key, { onDelete: 'restrict' }),
  fileName: text('file_name').notNull(), size: integer('size').notNull(), pageCount: integer('page_count').notNull(),
  sha256: text('sha256'),
  pageRotations: jsonb('page_rotations').$type<Record<string, number>>().default({}).notNull(),
  version: integer('version').default(1).notNull(), authorId: text('author_id').notNull(), authorName: text('author_name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, table => [index('line_scheme_revisions_bundle_idx').on(table.bundleId, table.createdAt),
  check('line_scheme_revisions_sha256_check', sql`${table.sha256} ~ '^[0-9a-f]{64}$'`),
  check('line_scheme_revisions_size_check', sql`${table.size} > 0 and ${table.size} <= 104857600`),
  check('line_scheme_revisions_pages_check', sql`${table.pageCount} between 1 and 100`)])

// Physical identity is independent of computational roots, which can change
// during an explicit officiality rebuild. Membership retains deleted node IDs.
export const lineSchemePhysicals = pgTable('line_scheme_physicals', {
  id: serial('id').primaryKey(), seedNodeId: integer('seed_node_id').notNull().unique(),
  lastLabel: text('last_label').notNull(), lastLineProgramId: integer('last_line_program_id'),
})
export const lineSchemeMembers = pgTable('line_scheme_members', {
  weldJointId: integer('weld_joint_id').primaryKey(),
  physicalId: integer('physical_id').notNull().references(() => lineSchemePhysicals.id, { onDelete: 'cascade' }),
}, table => [index('line_scheme_members_physical_idx').on(table.physicalId)])

export const lineSchemePoints = pgTable('line_scheme_points', {
  id: text('id').primaryKey(), revisionId: text('revision_id').notNull().references(() => lineSchemeRevisions.id, { onDelete: 'cascade' }),
  physicalId: integer('physical_id').notNull().references(() => lineSchemePhysicals.id, { onDelete: 'restrict' }),
  page: integer('page').notNull(), x: numeric('x', { precision: 12, scale: 9, mode: 'number' }).notNull(), y: numeric('y', { precision: 12, scale: 9, mode: 'number' }).notNull(),
}, table => [uniqueIndex('line_scheme_points_physical_idx').on(table.revisionId, table.physicalId),
  index('line_scheme_points_page_idx').on(table.revisionId, table.page, table.id),
  check('line_scheme_points_coordinates_check', sql`${table.page} between 1 and 100 and ${table.x} between 0 and 1 and ${table.y} between 0 and 1`)])

// Drawing symbols have no weld identity and never participate in weld statistics.
export const lineSchemeAnnotations = pgTable('line_scheme_annotations', {
  id: text('id').primaryKey(), revisionId: text('revision_id').notNull().references(() => lineSchemeRevisions.id, { onDelete: 'cascade' }),
  page: integer('page').notNull(), x: numeric('x', { precision: 12, scale: 9, mode: 'number' }).notNull(), y: numeric('y', { precision: 12, scale: 9, mode: 'number' }).notNull(),
  shape: text('shape').$type<'dot' | 'triangle' | 'line' | 'text'>().notNull(), label: text('label').notNull(), color: text('color').notNull(),
  note: text('note').notNull().default(''),
  leaderX: numeric('leader_x', { precision: 12, scale: 9, mode: 'number' }),
  leaderY: numeric('leader_y', { precision: 12, scale: 9, mode: 'number' }),
  textWidth: numeric('text_width', { precision: 8, scale: 3, mode: 'number' }),
  textHeight: numeric('text_height', { precision: 8, scale: 3, mode: 'number' }),
  size: integer('size').notNull(), strokeWidth: integer('stroke_width').notNull(), rotation: integer('rotation').notNull(),
}, table => [index('line_scheme_annotations_page_idx').on(table.revisionId, table.page, table.id),
  check('line_scheme_annotations_position_check', sql`${table.page} between 1 and 100 and ${table.x} between 0 and 1 and ${table.y} between 0 and 1`),
  check('line_scheme_annotations_shape_check', sql`${table.shape} in ('dot', 'triangle', 'line', 'text')`),
  check('line_scheme_annotations_style_check', sql`${table.size} in (16, 24, 32) and ${table.strokeWidth} between 1 and 3 and ${table.rotation} between 0 and 359`),
  check('line_scheme_annotations_label_check', sql`length(btrim(${table.label})) between 1 and case when ${table.shape} = 'text' then 1000 else 120 end`),
  check('line_scheme_annotations_leader_check', sql`(${table.leaderX} is null and ${table.leaderY} is null) or (${table.shape} = 'text' and ${table.leaderX} is not null and ${table.leaderY} is not null and ${table.leaderX} between 0 and 1 and ${table.leaderY} between 0 and 1)`),
  check('line_scheme_annotations_text_box_check', sql`(${table.textWidth} is null and ${table.textHeight} is null) or (${table.shape} = 'text' and ${table.textWidth} is not null and ${table.textHeight} is not null and ${table.textWidth} between 24 and 10000 and ${table.textHeight} between 24 and 10000)`),
  check('line_scheme_annotations_note_check', sql`length(${table.note}) <= 1000`),
  check('line_scheme_annotations_color_check', sql`${table.color} in ('#111827', '#dc2626', '#2563eb', '#16a34a', '#ea580c', '#6b7280', '#475569', '#0284c7', '#7c3aed', '#0f766e')`),
])

// Manual dimensions belong to a PDF revision, not to the changing joint label.
// Removing either marker or the revision removes the connected dimensions.
export const lineSchemeDimensions = pgTable('line_scheme_dimensions', {
  id: text('id').primaryKey(), revisionId: text('revision_id').notNull().references(() => lineSchemeRevisions.id, { onDelete: 'cascade' }),
  fromPointId: text('from_point_id').references(() => lineSchemePoints.id, { onDelete: 'cascade' }),
  toPointId: text('to_point_id').references(() => lineSchemePoints.id, { onDelete: 'cascade' }),
  fromAnnotationId: text('from_annotation_id').references(() => lineSchemeAnnotations.id, { onDelete: 'cascade' }),
  toAnnotationId: text('to_annotation_id').references(() => lineSchemeAnnotations.id, { onDelete: 'cascade' }),
  page: integer('page').notNull(), distanceMm: numeric('distance_mm', { mode: 'number' }).notNull(),
  color: text('color').notNull().default('#64748b'), strokeWidth: numeric('stroke_width', { mode: 'number' }).notNull().default(1.5),
  offsetX: numeric('offset_x', { precision: 12, scale: 9, mode: 'number' }).notNull(),
  offsetY: numeric('offset_y', { precision: 12, scale: 9, mode: 'number' }).notNull(),
}, table => [uniqueIndex('line_scheme_dimensions_pair_idx').on(table.revisionId, sql`coalesce('p:' || ${table.fromPointId}, 'a:' || ${table.fromAnnotationId})`, sql`coalesce('p:' || ${table.toPointId}, 'a:' || ${table.toAnnotationId})`),
  index('line_scheme_dimensions_page_idx').on(table.revisionId, table.page),
  index('line_scheme_dimensions_from_idx').on(table.fromPointId), index('line_scheme_dimensions_to_idx').on(table.toPointId),
  check('line_scheme_dimensions_value_check', sql`${table.distanceMm} > 0 and ${table.distanceMm} < 'Infinity'::numeric`),
  check('line_scheme_dimensions_style_check', sql`${table.color} in ('#64748b', '#111827', '#dc2626', '#2563eb', '#16a34a', '#ea580c', '#6b7280') and ${table.strokeWidth} in (1, 1.5, 2, 3)`),
  index('line_scheme_dimensions_from_annotation_idx').on(table.fromAnnotationId), index('line_scheme_dimensions_to_annotation_idx').on(table.toAnnotationId),
  check('line_scheme_dimensions_endpoints_check', sql`num_nonnulls(${table.fromPointId}, ${table.fromAnnotationId}) = 1 and num_nonnulls(${table.toPointId}, ${table.toAnnotationId}) = 1`),
  check('line_scheme_dimensions_pair_check', sql`coalesce('p:' || ${table.fromPointId}, 'a:' || ${table.fromAnnotationId}) < coalesce('p:' || ${table.toPointId}, 'a:' || ${table.toAnnotationId})`),
  check('line_scheme_dimensions_position_check', sql`${table.page} between 1 and 100 and ${table.offsetX} between -1 and 1 and ${table.offsetY} between -1 and 1`),
])

export const lineSchemeReceipts = pgTable('line_scheme_receipts', {
  id: text('id').primaryKey(), bundleId: integer('bundle_id').notNull().references(() => lineSchemeBundles.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull(), payloadHash: text('payload_hash').notNull(), result: jsonb('result').$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, table => [index('line_scheme_receipts_bundle_idx').on(table.bundleId, table.createdAt)])

// System-owned identity and physical replacement facts. Source IDs intentionally survive
// deletion of their referenced journal record; names cannot reattach a new object.
export const weldJointProgramStates = pgTable('weld_joint_program_states', {
  // Retain deleted nodes so restoration can find moved descendants through them.
  weldJointId: integer('weld_joint_id').primaryKey(),
  kind: text('kind').notNull(),
  physicalRootId: integer('physical_root_id'),
  sourceRowId: integer('source_row_id'),
  coilParentId: integer('coil_parent_id'),
  coilSide: integer('coil_side'),
  replacedByCoil: boolean('replaced_by_coil').notNull().default(false),
  replacementCoilIds: integer('replacement_coil_ids').array().notNull().default(sql`'{}'::integer[]`),
}, table => [
  index('weld_joint_program_states_root_idx').on(table.physicalRootId),
  index('weld_joint_program_states_coil_idx').on(table.coilParentId),
  index('weld_joint_program_states_source_idx').on(table.sourceRowId),
  check('weld_joint_program_states_kind_check', sql`${table.kind} in ('primary', 'repair', 'coil')`),
  check('weld_joint_program_states_side_check', sql`${table.coilSide} in (1, 2)`),
])

export const coilRestorationEvents = pgTable('coil_restoration_events', {
  token: text('token').primaryKey(),
  sourceWeldJointId: integer('source_weld_joint_id').notNull(),
  confirmedBy: text('confirmed_by').notNull(),
  snapshot: text('snapshot').notNull(),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }).defaultNow().notNull(),
}, table => [index('coil_restoration_events_source_idx').on(table.sourceWeldJointId)])

export const welderStamps = pgTable('welder_stamps', {
  id: serial('id').primaryKey(),
  naksStamp: text('naks_stamp'),
  welderName: text('welder_name'),
  internalStamp: text('internal_stamp'),
  weldType: text('weld_type'),
  materialGroups: text('material_groups'),
  diameterFrom: text('diameter_from'),
  diameterTo: text('diameter_to'),
  thicknessFrom: text('thickness_from'),
  thicknessTo: text('thickness_to'),
  validFrom: date('valid_from'),
  validTo: date('valid_to'),
  naksPermits: text('naks_permits'),
  dlsPermits: text('dls_permits'),
  archived: boolean('archived').default(false).notNull(),
  archivedAt: date('archived_at'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

export type WelderStamp = typeof welderStamps.$inferSelect
export type NewWelderStamp = typeof welderStamps.$inferInsert

export const welderStampSuspensions = pgTable('welder_stamp_suspensions', {
  id: serial('id').primaryKey(),
  naksStamp: text('naks_stamp').notNull(),
  suspendedFrom: date('suspended_from').notNull(),
  suspendedTo: date('suspended_to'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

export type WelderStampSuspension = typeof welderStampSuspensions.$inferSelect
export type NewWelderStampSuspension = typeof welderStampSuspensions.$inferInsert

export const duplicateControls = pgTable(
  'duplicate_controls',
  {
    id: serial('id').primaryKey(),
    weldJointId: integer('weld_joint_id')
      .notNull()
      .references(() => weldJoints.id, { onDelete: 'cascade' }),
    method: text('method').notNull(),
    result: text('result').notNull(),
    controlDate: date('control_date'),
    conclusion: text('conclusion'),
    conclusionDate: date('conclusion_date'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('duplicate_controls_weld_joint_id_id_idx').on(table.weldJointId, table.id),
  ],
)

export type DuplicateControl = typeof duplicateControls.$inferSelect
export type NewDuplicateControl = typeof duplicateControls.$inferInsert

export const preHeatTreatmentControls = pgTable(
  'pre_heat_treatment_controls',
  {
    id: serial('id').primaryKey(),
    weldJointId: integer('weld_joint_id')
      .notNull()
      .references(() => weldJoints.id, { onDelete: 'cascade' }),
    method: text('method').notNull(),
    requestName: text('request_name'),
    requestDate: date('request_date'),
    result: text('result'),
    conclusionDate: date('conclusion_date'),
    conclusionName: text('conclusion_name'),
    defectDescription: text('defect_description'),
    rkExposureConfirmedDiameter: numericNumber('rk_exposure_confirmed_diameter'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('pre_heat_treatment_controls_weld_method_uidx').on(table.weldJointId, table.method),
    index('pre_heat_treatment_controls_request_idx').on(table.method, table.requestDate, table.requestName),
    index('pre_heat_treatment_controls_conclusion_idx').on(table.method, table.conclusionDate, table.conclusionName),
    check('pre_heat_treatment_controls_method_check', sql`${table.method} in ('ВИК', 'РК', 'УЗК', 'ПВК')`),
  ],
)

export type PreHeatTreatmentControl = typeof preHeatTreatmentControls.$inferSelect
export type NewPreHeatTreatmentControl = typeof preHeatTreatmentControls.$inferInsert

export const pstoRepeatCycles = pgTable(
  'psto_repeat_cycles',
  {
    id: serial('id').primaryKey(),
    weldJointId: integer('weld_joint_id')
      .notNull()
      .references(() => weldJoints.id, { onDelete: 'cascade' }),
    sequence: integer('sequence').notNull(),
    pstoRequest: text('psto_request'),
    pstoRequestDate: date('psto_request_date'),
    pstoDate: date('psto_date'),
    heatTreatmentDiagram: text('heat_treatment_diagram'),
    pstoResult: text('psto_result'),
    pstoNote: text('psto_note'),
    tvmtRequest: text('tvmt_request'),
    tvmtRequestDate: date('tvmt_request_date'),
    tvmtResult: text('tvmt_result'),
    tvmtConclusionDate: date('tvmt_conclusion_date'),
    tvmtConclusion: text('tvmt_conclusion'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('psto_repeat_cycles_weld_sequence_uidx').on(table.weldJointId, table.sequence),
    index('psto_repeat_cycles_psto_request_idx').on(table.pstoRequestDate, table.pstoRequest),
    index('psto_repeat_cycles_tvmt_request_idx').on(table.tvmtRequestDate, table.tvmtRequest),
    check('psto_repeat_cycles_sequence_check', sql`${table.sequence} >= 2`),
  ],
)

export type PstoRepeatCycle = typeof pstoRepeatCycles.$inferSelect
export type NewPstoRepeatCycle = typeof pstoRepeatCycles.$inferInsert

export const dispatcherAcceptedWarnings = pgTable('dispatcher_accepted_warnings', {
  key: text('key').primaryKey(),
  kind: text('kind').notNull(),
  code: text('code'),
  title: text('title'),
  context: text('context'),
  weldJointId: integer('weld_joint_id').references(() => weldJoints.id, { onDelete: 'cascade' }),
  lineProgramId: integer('line_program_id').references(() => linePrograms.id, { onDelete: 'cascade' }),
  welderStampId: integer('welder_stamp_id').references(() => welderStamps.id, { onDelete: 'cascade' }),
  acceptedAt: timestamp('accepted_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index('accepted_warnings_joint_idx').on(table.weldJointId),
  index('accepted_warnings_line_idx').on(table.lineProgramId),
  index('accepted_warnings_stamp_idx').on(table.welderStampId),
  index('accepted_warnings_date_idx').on(table.acceptedAt, table.key),
])

export type DispatcherAcceptedWarning = typeof dispatcherAcceptedWarnings.$inferSelect
export type NewDispatcherAcceptedWarning = typeof dispatcherAcceptedWarnings.$inferInsert

export const dispatcherTaskIndexState = pgTable('dispatcher_task_index_state', {
  id: integer('id').primaryKey(),
  sourceRevision: integer('source_revision').default(0).notNull(),
  computedRevision: integer('computed_revision').default(-1).notNull(),
  repeatedTasks: text('repeated_tasks').default('[]').notNull(),
  welderStampExpiryTasks: text('welder_stamp_expiry_tasks').default('[]').notNull(),
  duplicateKeys: text('duplicate_keys').default('[]').notNull(),
  dirtyScopes: text('dirty_scopes').default('[]').notNull(),
  fullRebuild: boolean('full_rebuild').default(true).notNull(),
  computedAt: timestamp('computed_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

export type DispatcherTaskIndexState = typeof dispatcherTaskIndexState.$inferSelect

export const dispatcherRowTasks = pgTable(
  'dispatcher_row_tasks',
  {
    weldJointId: integer('weld_joint_id')
      .notNull()
      .references(() => weldJoints.id, { onDelete: 'cascade' }),
    taskKey: text('task_key').notNull(),
    code: text('code').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.weldJointId, table.taskKey] }),
    index('dispatcher_row_tasks_code_weld_idx').on(table.code, table.weldJointId),
    index('dispatcher_row_tasks_task_key_idx').on(table.taskKey),
  ],
)

export type DispatcherRowTask = typeof dispatcherRowTasks.$inferSelect

export const dispatcherTaskPages = pgTable('dispatcher_task_pages', {
  scopeKey: text('scope_key').notNull(),
  pageNumber: integer('page_number').notNull(),
  taskCount: integer('task_count').notNull(),
  tasks: text('tasks').notNull(),
}, (table) => [primaryKey({ columns: [table.scopeKey, table.pageNumber] })])

export type DispatcherTaskPage = typeof dispatcherTaskPages.$inferSelect

export const dispatcherBackgroundTaskIndexState = pgTable('dispatcher_background_task_index_state', {
  id: integer('id').primaryKey(),
  status: text('status').default('idle').notNull(),
  computedSourceRevision: integer('computed_source_revision').default(-1).notNull(),
  computedAt: timestamp('computed_at', { withTimezone: true }),
  startedAt: timestamp('started_at', { withTimezone: true }),
  lastError: text('last_error'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

export type DispatcherBackgroundTaskIndexState = typeof dispatcherBackgroundTaskIndexState.$inferSelect

export const dispatcherBackgroundRowTasks = pgTable(
  'dispatcher_background_row_tasks',
  {
    weldJointId: integer('weld_joint_id')
      .notNull()
      .references(() => weldJoints.id, { onDelete: 'cascade' }),
    taskKey: text('task_key').notNull(),
    code: text('code').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.weldJointId, table.taskKey] }),
    index('dispatcher_background_row_tasks_code_idx').on(table.code),
    index('dispatcher_background_row_tasks_task_key_idx').on(table.taskKey),
  ],
)

export type DispatcherBackgroundRowTask = typeof dispatcherBackgroundRowTasks.$inferSelect

export const derivedCalculationState = pgTable('derived_calculation_state', {
  id: integer('id').primaryKey(),
  sourceRevision: integer('source_revision').default(0).notNull(),
  // Source revision through which every writer recorded line dependencies.
  lineOverviewTrackedRevision: integer('line_overview_tracked_revision').notNull().default(-1),
  lineOverviewFloor: integer('line_overview_floor').notNull().default(-1),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

export type DerivedCalculationState = typeof derivedCalculationState.$inferSelect

// A full invalidation clears these per-line watermarks. Repeated changes to
// either line family update the same normalized identity, including on moves.
export const lineProgramOverviewRevisions = pgTable('line_program_overview_revisions', {
  identityKey: text('identity_key').primaryKey(),
  sourceRevision: integer('source_revision').notNull(),
})

export const derivedCalculationCache = pgTable(
  'derived_calculation_cache',
  {
    cacheKey: text('cache_key').primaryKey(),
    sourceRevision: integer('source_revision').notNull(),
    payload: text('payload').notNull(),
    computedAt: timestamp('computed_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('derived_calculation_cache_source_revision_idx').on(table.sourceRevision),
  ],
)

export type DerivedCalculationCache = typeof derivedCalculationCache.$inferSelect

export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

export type AppSetting = typeof appSettings.$inferSelect
export type NewAppSetting = typeof appSettings.$inferInsert

// Durable acknowledgement for explicitly confirmed document operations. Kept
// in their transaction so a lost HTTP response is distinguishable from rollback.
export const documentOperationReceipts = pgTable('document_operation_receipts', {
  id: text('id').primaryKey(),
  requestHash: text('request_hash').notNull(),
  result: text('result').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})

export const documentTemplates = pgTable('document_templates', {
  id: text('id').primaryKey(),
  blobKey: text('blob_key').notNull(),
  fileName: text('file_name').notNull(),
  fileType: text('file_type').notNull(),
  fileSize: integer('file_size').notNull(),
  metadata: text('metadata').notNull(),
  options: text('options'),
  constructorConfig: text('constructor_config'),
  uploadedAt: timestamp('uploaded_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

export type DocumentTemplate = typeof documentTemplates.$inferSelect
export type NewDocumentTemplate = typeof documentTemplates.$inferInsert

export const generatedDocuments = pgTable(
  'generated_documents',
  {
    id: serial('id').primaryKey(),
    type: text('type').notNull(),
    title: text('title').notNull(),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    periodFrom: date('period_from'),
    periodTo: date('period_to'),
    rowCount: integer('row_count').notNull().default(0),
    wdiTotal: numericNumber('wdi_total'),
    documentNumber: integer('document_number'),
    journalProject: text('journal_project'),
    journalSubtitle: text('journal_subtitle'),
    journalLine: text('journal_line'),
    journalOptions: jsonb('journal_options').$type<{ officialOnly: boolean; actualOnly: boolean; goodOnly: boolean }>(),
    sourceMetadata: text('source_metadata'),
    specialists: jsonb('specialists').$type<DocumentSpecialists>(),
    specialistsRevision: integer('specialists_revision').default(0).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('generated_documents_type_created_at_idx').on(table.type, table.createdAt),
    index('generated_documents_type_period_title_idx').on(table.type, table.periodFrom, table.title),
    uniqueIndex('generated_documents_journal_line_idx').on(
      sql`lower(${table.journalProject})`, sql`lower(${table.journalSubtitle})`, sql`lower(${table.journalLine})`,
    ).where(sql`${table.journalLine} is not null`),
  ],
)

export type GeneratedDocument = typeof generatedDocuments.$inferSelect
export type NewGeneratedDocument = typeof generatedDocuments.$inferInsert

export const generatedDocumentWeldJoints = pgTable(
  'generated_document_weld_joints',
  {
    documentId: integer('document_id')
      .notNull()
      .references(() => generatedDocuments.id, { onDelete: 'cascade' }),
    weldJointId: integer('weld_joint_id')
      .notNull()
      .references(() => weldJoints.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.documentId, table.weldJointId] }),
    index('generated_document_weld_joints_weld_joint_idx').on(table.weldJointId),
  ],
)

export type GeneratedDocumentWeldJoint = typeof generatedDocumentWeldJoints.$inferSelect
export type NewGeneratedDocumentWeldJoint = typeof generatedDocumentWeldJoints.$inferInsert
