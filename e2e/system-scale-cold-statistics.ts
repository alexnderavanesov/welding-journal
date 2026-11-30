import assert from 'node:assert/strict'
import { basename, dirname } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { expect, type Page, type TestInfo } from '@playwright/test'
import { buildDerivedCalculationCacheKey } from '../src/lib/derived-calculation-cache-key'
import { STATISTICS_CACHE_NAMESPACE } from '../src/lib/statistics-result-version'
import { withE2eDatabase } from './database'
import { auditSqlDetails } from './audit-sql'

export function isStatisticsFixFixture() {
  return process.env.AUDIT_SCALE_CONTAINER==='1' && process.env.E2E_DATABASE_PROFILE==='scale-500k-cold' &&
    /^cold-candidate-statistics-(fix|final)$/.test(basename(dirname(process.env.E2E_AUTH_STATE ?? '')))
}

/** Start before browser input, finish after its successful response and fresh PDF control. */
export async function coldStatisticsEvidence(tab:'general'|'lnk'|'psto'|'welders', prior:'empty'|'evict-one',period={from:'',to:''}) {
  assert(isStatisticsFixFixture())
  const key=buildDerivedCalculationCacheKey(STATISTICS_CACHE_NAMESPACE, {
    tab:tab==='psto'?'lnk':tab, projectFilter:[],selectedSubtitles:[],...period,
    unit:tab==='general'?'wdi':'joints',jointFilter:'all',controlDynamicsScale:'auto',weldingDynamicsScale:'auto',schemesVersion:undefined,
  })
  const removed=await withE2eDatabase(async db=>{
    await db.query('begin')
    try {
      let previous=null
      if(prior==='evict-one') {
        const deleted=await db.query('delete from derived_calculation_cache where cache_key=$1 returning source_revision,computed_at',[key])
        assert((deleted.rowCount ?? 0)<=1)
        previous=deleted.rows[0] ?? null
      }
      assert.equal((await db.query('select 1 from derived_calculation_cache where cache_key=$1',[key])).rowCount,0)
      await db.query('commit')
      return previous
    } catch(error){await db.query('rollback');throw error}
  })
  const readRows=async()=> (await auditSqlDetails())?.resources?.reads.pre_heat_treatment_controls?.rows ?? 0
  const before=await readRows()
  return async(page:Page, info:TestInfo)=>{
    const cache=await withE2eDatabase(async db=>{
      const {rows}=await db.query(`select c.source_revision=s.source_revision as fresh,c.source_revision,c.computed_at,
        octet_length(c.payload) as bytes from derived_calculation_cache c cross join derived_calculation_state s
        where c.cache_key=$1 and s.id=1`,[key])
      assert.equal(rows.length,1)
      assert.equal(rows[0].fresh,true)
      assert(rows[0].bytes>0)
      return rows[0]
    })
    // Every joint has two before-heat controls in this synthetic source.
    // General excludes supports and physical replacements.
    const minimum=tab==='general'||tab==='welders'?790000:1000000
    await expect.poll(async()=>await readRows()-before).toBeGreaterThanOrEqual(minimum)
    const sourceHeatRows=(await readRows())-before
    // These visible values are from the independent full unbounded calculation
    // on the unmodified 500k fixture. Only the receipt's clone is eligible.
    if(tab==='general') {
      await expect(page.getByText('Сварено за период',{exact:true}).locator('..').locator('.text-xl')).toHaveText('167 997,48')
    } else if(tab==='welders') {
      await expect(page.locator('[data-statistics-grid=welders] .ag-row [col-id=stamp] button').first()).toBeVisible()
    } else {
      const expected=tab==='lnk'?[1000004,1000000]:[500000,500000]
      const section=page.getByRole('heading',{name:tab==='lnk'?'ЛНК':'ПСТО',exact:true}).locator('xpath=ancestor::section[1]')
      await expect(section.getByRole('button',{name:'Требуется: '+expected[0],exact:true})).toBeVisible()
      await expect(section.getByRole('button',{name:'Заявлено: '+expected[1],exact:true})).toBeVisible()
    }
    await writeFile(info.outputPath('cold-source-'+tab+'.json'),JSON.stringify({key,removed,cache,sourceHeatRows},null,2))
  }
}
