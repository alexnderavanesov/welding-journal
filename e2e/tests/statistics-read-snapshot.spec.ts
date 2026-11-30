import { expect, test } from '@playwright/test'
import { cleanupLineProgramProjects, withLineProgramFixture } from '../line-program-fixtures'
import { computeStatisticsServerResult } from '../../src/server/statistics'
import { readAcrossCommittedWrite } from '../interleaved-read'

const project = 'E2E statistics coherent topology'
test.afterEach(() => cleanupLineProgramProjects([project]))

for (const tab of ['general', 'lineSummary'] as const) test(`${tab}: статистика не смешивает старые стыки с новой физической заменой`, async () => {
  const root = await withLineProgramFixture(async db => {
    const { rows: [row] } = await db.query(`insert into weld_joints(project_title,subtitle_code,line,joint,
      connection_type,weld_date,officiality,revision_actuality,has_vik,vik_result,has_uzk,uzk_result)
      values($1,'SNAP','SNAP-L','S1','С17','2026-09-01','действующий','актуальная','да','годен','да','вырез') returning id`, [project])
    await db.query(`insert into weld_joint_program_states(weld_joint_id,kind,physical_root_id,replaced_by_coil)
      values($1,'primary',$1,false)`, [row.id])
    return row.id as number
  })
  const input = { tab, projectFilter: project.toLowerCase(), unit: 'joints' as const }
  const read = async () => {
    const result = await computeStatisticsServerResult(input)
    return tab === 'general' ? result.generalProgressSummary : result.lineSummary
  }
  // General production now excludes the current rejected joint. Line summary
  // still measures welding dates; both must read a coherent physical topology.
  const beforeReplacement = { total: 1, completed: tab === 'general' ? 0 : 1 }
  expect(await read()).toMatchObject(beforeReplacement)

  const replaceWithCoil = () => withLineProgramFixture(async db => {
    // Two valid database states: one physical connection, then two welded
    // sides. An intervening read must never report zero surviving connections.
    const { rows } = await db.query(`insert into weld_joints(project_title,subtitle_code,line,joint,
      connection_type,weld_date,officiality,revision_actuality,has_vik,vik_result,has_uzk,uzk_result)
      select $1,'SNAP','SNAP-L','S1Y'||n,'С17','2026-09-03','действующий','актуальная','да','годен','да','годен'
      from generate_series(1,2) n returning id`, [project])
    await db.query(`update weld_joint_program_states set replaced_by_coil=true,replacement_coil_ids=$2
      where weld_joint_id=$1`, [root, rows.map(row => row.id)])
    for (const [index, row] of rows.entries()) await db.query(`insert into weld_joint_program_states
      (weld_joint_id,kind,physical_root_id,source_row_id,coil_parent_id,coil_side)
      values($1,'coil',$1,$2,$2,$3)`, [row.id, root, index + 1])
  })
  const snapshot = await readAcrossCommittedWrite(read,
    statement => statement.includes('from "weld_joints"') && statement.includes('"connection_type"'), replaceWithCoil)
  expect(snapshot).toMatchObject(beforeReplacement)
  expect(await read()).toMatchObject({ total: 2, completed: 2 })
})

test('выбор проекта и шифра включает все видимые варианты написания в статистике', async () => {
  const name = 'E2E Статистика Начало'
  const padded = `\u00a0${name.toUpperCase()}\u00a0`
  const other = `${name} 2`
  try {
    await withLineProgramFixture(async db => {
      for (const [projectTitle, subtitle, line] of [
        [name, 'КОД', 'A'], [padded, 'Код', 'B'], [name, '\tКОД\t', 'C'],
        [name, 'Чужой шифр', 'D'], [other, 'КОД', 'E'],
      ]) {
        await db.query(`insert into weld_joints(project_title,subtitle_code,line,joint,connection_type,weld_date)
          values ($1,$2,$3,'F1','С17','2026-09-10')`, [projectTitle, subtitle, line])
      }
    })
    const projectFilter = name.toLowerCase()
    const general = await computeStatisticsServerResult({ tab: 'general', projectFilter })
    expect(general.summary.totalRows).toBe(4)
    expect(general.subtitleOptions.map(option => option.value).sort()).toEqual(['код', 'чужой шифр'])
    const selected = { projectFilter, selectedSubtitles: ['код'] }
    const summary = await computeStatisticsServerResult({ tab: 'lineSummary', ...selected })
    expect(summary.lineSummary.rows.map(row => row.line).sort()).toEqual(['A', 'B', 'C'])
    expect(summary.subtitleOptions).toEqual([])
    const missing = await computeStatisticsServerResult({ tab: 'general', projectFilter: [name + '-удален'] })
    expect(missing.summary.totalRows).toBe(0)
  } finally {
    await cleanupLineProgramProjects([name, padded, other])
  }
})

test('граница партии сохраняет физический ремонт, историю тёзки и точные переходы статистики', async () => {
  test.setTimeout(180_000)
  const legacy = `\u00a0${project.toUpperCase()}\u00a0`
  try {
    const { planned, otherLine, repair } = await withLineProgramFixture(async db => {
      const { rows } = await db.query(`insert into weld_joints(project_title,subtitle_code,line,joint,weld_date,
        connection_type,wdi,officiality,has_vik,vik_result,stamp_1_k_fact,material_group)
        values
          ($1,'КОД','Л1','S70',null,'С17',2.5,'действующий','да',null,null,null),
          ($1,'КОД','Л2','S70',null,'С17',1,'действующий','да',null,null,null),
          ($2,' код ',' л1 ','s70','2024-03-01','С17',2.5,'неофициальный','да','вырез',null,null),
          ($2,' код ',' л1 ','S41','2024-03-01','С17',1,'действующий','да','ремонт',null,null),
          ($1,'КОД','Л1','S41R1','2026-09-03','С17',2.5,'действующий','да','годен','AA01','M01')
        returning id,line,joint,weld_date`, [project, legacy])
      const find = (line: string, joint: string) => rows.find(row => row.line === line && row.joint === joint)!.id as number
      return { planned: find('Л1', 'S70'), otherLine: find('Л2', 'S70'), repair: find('Л1', 'S41R1') }
    })
    async function read(tab: 'general' | 'lnk', unit: 'joints' | 'wdi') {
      const result = await computeStatisticsServerResult({ tab, unit, jointFilter: 's',
        projectFilter: project, selectedSubtitles: ['код'], from: '2026-09-01', to: '2026-09-30' })
      return { summary: result.summary, states: result.generalStateRowIds, dynamics: result.weldingDynamics,
        unofficial: result.unofficialRowIds, lines: result.generalProgressSummary.rows.filter(row => row.line !== 'Буфер') }
    }
    const reports = [['general', 'joints'], ['general', 'wdi'], ['lnk', 'joints']] as const
    const before = []
    for (const [tab, unit] of reports) before.push(await read(tab, unit))
    expect(before[0].states).toMatchObject({ backlogWaitingRepair: [planned], backlogWaitingWeld: [otherLine], good: [repair] })
    expect(before[0].summary).toMatchObject({ totalRows: 1, welded: 1, completedRepairs: 1 })
    expect(before[0].dynamics).toMatchObject({ totalWelders: 1, welderShiftCount: 1, totalValue: 1 })
    expect(before[1].summary).toMatchObject({ welded: 2.5, completedRepairs: 2.5 })
    expect(before[0].lines.find(row => row.line.trim().toUpperCase() === 'Л1')).toMatchObject({ physicalTotal: 2, completedRowIds: [repair] })
    // These dated joints lie between the current undated joint and its older rejected namesake
    // in the report order. They are outside the selected month and have no control events.
    await withLineProgramFixture(db => db.query(`insert into weld_joints(project_title,subtitle_code,line,joint,
      connection_type,weld_date,officiality) select $1,'КОД','Буфер','S'||(n+20000),'С17','2026-04-01','действующий'
      from generate_series(1,32769) n`, [project]))
    for (const [index, [tab, unit]] of reports.entries()) expect(await read(tab, unit)).toEqual(before[index])
    // Commit a new outcome between the history read and the representative batches.
    const snapshot = await readAcrossCommittedWrite(() => read('general', 'joints'),
      statement => statement.includes('from "duplicate_controls"'),
      () => withLineProgramFixture(db => db.query("update weld_joints set vik_result='вырез' where id=$1", [repair])))
    expect(snapshot).toEqual(before[0])
    const refreshed = await read('general', 'joints')
    expect(refreshed.summary).toMatchObject({ welded: 0, rejected: 1 })
    expect(refreshed.states.rejected).toEqual([repair])
  } finally {
    await cleanupLineProgramProjects([legacy])
  }
})
