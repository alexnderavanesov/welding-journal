import { expect, test } from '@playwright/test'
import { withE2eDatabase } from '../database'
import { cleanupLineProgramProjects, withLineProgramFixture } from '../line-program-fixtures'
import { rpcName } from '../rpc'
import { getDispatcherTaskIndexSnapshot } from '@/server/dispatcher-task-index'

const project = 'E2E исправление одноимённого стыка'
const sourceLine = 'DUPE-1', targetLine = 'DUPE-2'

test.afterEach(async ({ page }) => {
  await page.close()
  await withLineProgramFixture(db => db.query('delete from weld_joint_program_states where weld_joint_id in (select id from weld_joints where project_title=$1)', [project]))
  await cleanupLineProgramProjects([project])
})

async function seedNamesakes() {
  return withLineProgramFixture(async db => {
    const lines = await db.query(`insert into line_programs(project_title,subtitle_code,line,category,group_name,weld_control_percent,pvk_control_percent)
      select $1,'U',line,'II','Б(а)',0,0 from unnest($2::text[]) line returning id,line`, [project, [sourceLine, targetLine]])
    const { rows } = await db.query(`insert into weld_joints(line_program_id,project_title,subtitle_code,line,joint,category,group_name,weld_control_percent,pvk_control_percent,
        officiality,revision_actuality,has_vik,isometry,welding_journal_note)
      select $1,$2,'U',$3,'S1','II','Б(а)',0,0,'действующий','актуальная','да','ISO-'||n,'Заметка '||n
      from generate_series(1,2) n returning id`, [lines.rows.find(row => row.line === sourceLine).id, project, sourceLine])
    for (const { id } of rows) {
      const doc = await db.query(`insert into generated_documents(type,title,file_name,mime_type,row_count)
        values('weldingJournal',$1,'history.xlsx','application/octet-stream',1) returning id`, [project])
      await db.query('insert into generated_document_weld_joints(document_id,weld_joint_id) values($1,$2)', [doc.rows[0].id, id])
    }
    return rows.map(row => Number(row.id))
  })
}

function stored() {
  return withE2eDatabase(async db => (await db.query(`select w.id,w.line,w.joint,w.isometry,w.welding_journal_note,l.document_id
    from weld_joints w left join generated_document_weld_joints l on l.weld_joint_id=w.id
    where w.project_title=$1 order by w.id,l.document_id`, [project])).rows)
}

test('перенос не выбирает по порядку строк родителя ремонта; сохранённая связь с прежним именем защищена и при переименовании', async ({ page }) => {
  const [first, second] = await seedNamesakes()
  const movedChild = await withLineProgramFixture(async db => {
    const result = await db.query(`insert into weld_joints(line_program_id,project_title,subtitle_code,line,joint)
      select line_program_id,project_title,subtitle_code,line,'S1R1' from weld_joints where id=$1 returning id`, [first])
    const child = Number(result.rows[0].id)
    await db.query("update weld_joints set vik_request='ВИК-'||id where id=any($1::int[])", [[first, second, child]])
    return child
  })
  const picture = page.getByRole('dialog', { name: /Картина стыка/ })
  for (const id of [first, second, movedChild]) {
    await page.goto(`/journal?joint=${id}`)
    await expect(picture.getByText(`Показана история выбранной записи №${id}.`, { exact: false })).toBeVisible()
    await expect(picture.getByRole('button', { name: /^Открыть стык .+ в текущем отчете$/ })).toHaveCount(1)
    await expect(picture.getByRole('button', { name: `ВИК-${id}`, exact: true })).toBeVisible()
    await expect(picture.getByRole('button', { name: /^ВИК-\d+$/ })).toHaveCount(1)
    await expect(picture.getByRole('heading', { name: 'Что дальше' })).toHaveCount(0)
  }
  const editor = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Редактирование стыка', exact: true }) })
  await page.goto(`/journal?editor=${second}&field=line`)
  const line = editor.locator('span').filter({ hasText: /^Линия$/ }).locator('..').getByRole('textbox')
  const preview = page.waitForResponse(response => response.url().includes('/_serverFn/') && rpcName(response.url()).startsWith('getPstoWeldLineMovePreview_'))
  await line.fill(targetLine)
  await line.press('Tab')
  expect(await (await preview).text()).toContain('несколько официальных базовых стыков S1')
  await expect(page.getByRole('button', { name: 'Подтвердить перенос', exact: true })).toHaveCount(0)
  await withLineProgramFixture(async db => {
    await db.query('update weld_joints set joint=$1 where id=$2', ['F15R1', movedChild])
    await db.query(`insert into weld_joint_program_states(weld_joint_id,kind,physical_root_id,source_row_id)
      values($1,'repair',$2,$2) on conflict(weld_joint_id) do update set kind='repair',physical_root_id=$2,source_row_id=$2`, [movedChild, first])
  })
  await page.goto(`/journal?joint=${first}`)
  await expect(picture.getByText(/сохранена связь с ремонтом/)).toBeVisible()
  await expect(picture.getByRole('button', { name: `ВИК-${first}`, exact: true })).toBeVisible()
  await page.goto(`/journal?editor=${second}&field=joint`)
  await editor.getByRole('textbox', { name: 'Стык', exact: true }).fill('S1/2')
  await editor.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(editor).toBeHidden()
  const before = await stored()
  expect(before.find(row => row.id === second)?.joint).toBe('S1/2')
  await page.goto(`/journal?joint=${first}`)
  await expect(picture.getByText(/сохранена связь с ремонтом/)).toBeVisible()
  await expect(picture.getByRole('button', { name: `ВИК-${first}`, exact: true })).toBeVisible()
  await page.goto(`/journal?editor=${first}&field=line`)
  const blockedPreview = page.waitForResponse(response => response.url().includes('/_serverFn/') && rpcName(response.url()).startsWith('getPstoWeldLineMovePreview_'))
  await line.fill(targetLine)
  await line.press('Tab')
  expect(await (await blockedPreview).text()).toContain('сохранена связь с ремонтом')
  await page.goto(`/journal?editor=${first}&field=joint`)
  await editor.locator('span').filter({ hasText: /^Стык$/ }).locator('..').getByRole('textbox').fill('S1/1')
  const save = page.waitForResponse(response => response.url().includes('/_serverFn/') && rpcName(response.url()).startsWith('updateWeldJoint_'))
  await editor.getByRole('button', { name: 'Сохранить', exact: true }).click()
  expect(await (await save).text()).toContain('сохранена связь с ремонтом')
  await expect(editor).toBeVisible()
  expect(await stored()).toEqual(before)
})

test('картина стыка разделяет программы и наследуемую историю при неполной привязке ID линии', async ({ page }) => {
  const rows = await withLineProgramFixture(async db => (await db.query<{ id: number; line: string; joint: string }>(
    `with programs as (
       insert into line_programs(project_title,subtitle_code,line,category,group_name,weld_control_percent,pvk_control_percent)
       select $1,'U',line,'II','Б(а)',0,0 from unnest(array['A B','AB']) line returning id,line
     )
     insert into weld_joints(line_program_id,project_title,subtitle_code,line,joint)
     select case when j.linked then p.id end,$1,'U',j.line,j.joint
     from (values ('A B','S1',true), ('A B','S1W1',false), ('AB','S1',false), ('AB','S1R1',true),
       ($2::text,'S1',false), ($2::text,'S1W2',false)) j(line,joint,linked)
     left join programs p on p.line=j.line returning id,line,joint`, [project, 'A\tB'],
  )).rows)
  const picture = page.getByRole('dialog', { name: 'Картина стыка S1', exact: true })
  const continuations = new Map([['A B', 'S1W1'], ['AB', 'S1R1'], ['A\tB', 'S1W2']])
  for (const root of rows.filter(row => row.joint === 'S1')) {
    await page.goto(`/journal?joint=${root.id}`)
    await expect(picture.getByRole('button', { name: 'Открыть стык S1 в текущем отчете', exact: true })).toBeVisible()
    for (const joint of continuations.values()) {
      await expect(picture.getByRole('button', { name: `Открыть стык ${joint} в текущем отчете`, exact: true }))
        .toHaveCount(joint === continuations.get(root.line) ? 1 : 0)
    }
    await expect(picture.getByText(/несколько официальных базовых/)).toHaveCount(0)
  }
})

for (const field of ['joint', 'line'] as const) {
  test(`две официальные строки S1 — карточка исправляет только выбранный ID (${field})`, async ({ page }) => {
    const [first, second] = await seedNamesakes(), before = await stored()
    const id = field === 'joint' ? first : second
    const duplicateTasks = async () => (await getDispatcherTaskIndexSnapshot({ ensureFresh: true })).repeatedJointTasks
      .filter(task => task.row.projectTitle === project && task.kind === 'duplicate-check')
    expect(await duplicateTasks()).toHaveLength(1)
    await page.goto(`/journal?joint=${id}`)
    const picture = page.getByRole('dialog', { name: /Картина стыка S1/ })
    await expect(picture.getByRole('button', { name: 'Открыть стык S1 в текущем отчете', exact: true })).toHaveCount(1)

    await page.goto(`/journal?editor=${id}&field=${field}`)
    const editor = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Редактирование стыка', exact: true }) })
    const fieldLabel = field === 'line' ? 'Линия' : 'Стык'
    const control = editor.locator('span').filter({ hasText: new RegExp(`^${fieldLabel}$`) }).locator('..').getByRole('textbox')
    const value = field === 'line' ? targetLine : 'S1/1'
    const preview = field === 'line' ? page.waitForResponse(response => response.url().includes('/_serverFn/') &&
      rpcName(response.url()).startsWith('getPstoWeldLineMovePreview_')) : null
    await control.fill(value)
    await control.press('Tab')
    if (preview) await preview
    await expect(page.getByRole('button', { name: 'Подтвердить перенос', exact: true })).toHaveCount(0)
    await editor.getByRole('button', { name: 'Сохранить', exact: true }).click()
    await expect(editor).toBeHidden()
    expect(await stored()).toEqual(before.map(row => row.id === id ? { ...row, [field]: value } : row))
    expect(await duplicateTasks()).toHaveLength(0)
  })
}
