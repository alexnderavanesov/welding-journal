import assert from 'node:assert/strict'
import type { Client } from 'pg'

/** Independent of the staging rows used by the generator. Check published
 * document membership and every explicit stage/cycle reference in storage. */
export async function verifySystemScaleSources(db: Client, count: number) {
  const memberships = (await db.query(`select count(*)::int documents, sum(d.row_count)::int declared_links,
    sum((d.source_metadata::jsonb->>'positionCount')::int)::int declared_positions,
    count(*) filter(where d.row_count is distinct from r.members)::int invalid_documents
    from generated_documents d left join (
      select document_id,count(*)::int members from generated_document_weld_joints group by document_id
    ) r on r.document_id=d.id`)).rows[0]
  assert.deepEqual(memberships, {documents:count*5,declared_links:count*72/5,declared_positions:count*82/5,invalid_documents:0})
  const methods=(await db.query(`select count(*)::int documents,
    count(*) filter(where d.source_metadata::jsonb->>'methodCode' is distinct from m.expected
      or d.source_metadata::jsonb->'methodCodes' is distinct from jsonb_build_array(m.expected))::int invalid_methods
    from generated_documents d join (values ('system:lnkConclusionVik','ВИК'),
      ('system:lnkConclusionRk','РК'),('system:lnkConclusionUzk','УЗК')) m(storage,expected)
      on d.type=m.storage`)).rows[0]
  assert.deepEqual(methods,{documents:count*6/5,invalid_methods:0})
  const sources = (await db.query(`select count(*)::int positions,
    count(*) filter(where r.weld_joint_id is null)::int missing_memberships,
    count(*) filter(where not coalesce(case p.kind
      when 'beforeHeatTreatment' then c.weld_joint_id=p."weldJointId" and c.method=p."methodCode"
        and d.title=case when d.type='system:lnkRequest' then c.request_name else c.conclusion_name end
      when 'pstoCycle' then case when p.sequence=1 then p."relationId"=p."weldJointId"
        and d.title=case d.type when 'system:pstoRequest' then primary_weld.psto_request
          when 'system:pstoConclusion' then primary_weld.heat_treatment_diagram
          when 'system:tvmtRequest' then primary_weld.tvmt_request
          when 'system:tvmtConclusion' then primary_weld.tvmt_conclusion end
        else repeat.weld_joint_id=p."weldJointId" and repeat.sequence=p.sequence
          and d.title=case d.type when 'system:pstoRequest' then repeat.psto_request when 'system:pstoConclusion' then repeat.heat_treatment_diagram
          when 'system:tvmtRequest' then repeat.tvmt_request when 'system:tvmtConclusion' then repeat.tvmt_conclusion end end
      else false end,false))::int invalid_sources
    from generated_documents d cross join lateral jsonb_to_recordset(d.source_metadata::jsonb->'sourcePositions')
      p(kind text,"weldJointId" int,"relationId" int,sequence int,"methodCode" text)
    left join generated_document_weld_joints r on r.document_id=d.id and r.weld_joint_id=p."weldJointId"
    left join pre_heat_treatment_controls c on p.kind='beforeHeatTreatment' and c.id=p."relationId"
    left join weld_joints primary_weld on p.kind='pstoCycle' and p.sequence=1 and primary_weld.id=p."weldJointId"
    left join psto_repeat_cycles repeat on p.kind='pstoCycle' and p.sequence>1 and repeat.id=p."relationId"`)).rows[0]
  assert.deepEqual(sources, {positions:count*42/5,missing_memberships:0,invalid_sources:0})
  return { memberships, methods, sources }
}
