// 使い捨ての保管庫で標準テンプレート、保存と使い回し、削除後の本文を確認する。
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import path from 'node:path'
import {chromium} from 'playwright'

const server=spawn(process.env.POTION_PYTHON||'python',[path.resolve('../scripts/test_server.py')],
  {stdio:['pipe','pipe','inherit']})
const exited=once(server,'exit')
let browser
try{
  const [data]=await once(server.stdout,'data')
  browser=await chromium.launch({channel:'msedge',headless:true})
  const page=await browser.newPage({reducedMotion:'reduce'})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  try{await page.goto(JSON.parse(data).url)}catch{throw Error('一時保管庫を開けませんでした。')}
  const status=text=>page.waitForFunction(s=>document.getElementById('status').textContent===s,text)
  const dialog=name=>page.getByRole('dialog',{name,exact:true})
  const button=(parent,name)=>parent.getByRole('button',{name,exact:true})
  const picker=dialog('ページテンプレート')
  const create=button(picker,'このテンプレートで作成')
  const active=()=>page.locator('.tab-select[aria-selected=true]').getAttribute('id')
  async function open(){
    await page.locator('#settings').click()
    await page.locator('#settings-tab-5').click()
    await button(page,'テンプレートを開く').click()
    await picker.waitFor()
  }
  async function edit(dialogName,name,submit){
    const modal=dialog(dialogName)
    await modal.getByLabel('テンプレート名',{exact:true}).fill(name)
    await button(modal,submit).click()
    await modal.waitFor({state:'detached'})
  }
  await status('未入力')
  await open()
  for(const title of ['議事録','日報','プロジェクト計画','タスク管理']){
    await button(picker,title).click()
    assert.ok((await picker.locator('.template-preview h3').textContent()).includes(title))
    assert.equal(await create.isEnabled(),true)
  }
  await create.click()
  await status('保存済み')
  assert.equal(await page.locator('#editor .page-title').textContent(),'タスク管理')
  assert.equal(await page.locator('#editor input[type=checkbox]').count(),3)
  const first=await active()
  console.log('PASS 4種類の標準テンプレートとチェックリストの作成・保存')

  await page.locator('#auto-save').uncheck()
  await page.locator('#editor .tiptap p').last().click()
  await page.keyboard.insertText('今週の準備')
  await status('未保存の変更')
  await page.locator('#page-menu').click()
  await page.locator('#template-save').click()
  await edit('テンプレートとして保存','週次チェック','保存')
  await status('保存済み')
  await open()
  await button(picker,'週次チェック').click()
  await button(picker,'名前を変更').click()
  await edit('テンプレート名を変更','自分用のチェックリスト','変更')
  await button(picker,'自分用のチェックリスト').waitFor()
  await button(picker,'キャンセル').click()
  await picker.waitFor({state:'detached'})
  await page.reload()
  await status('保存済み')
  await open()
  await button(picker,'自分用のチェックリスト').click()
  await picker.locator('.template-preview').getByText('今週の準備',{exact:true}).waitFor()
  await create.click()
  await picker.waitFor({state:'detached'})
  await status('保存済み')
  assert.notEqual(await active(),first)
  assert.ok((await page.locator('#editor').textContent()).includes('今週の準備'))
  console.log('PASS 手動保存のページから登録・名前変更・再読込・別ページとして作成')

  await open()
  await button(picker,'自分用のチェックリスト').click()
  await button(picker,'削除').click()
  await button(dialog('テンプレートを削除'),'削除').click()
  await dialog('テンプレートを削除').waitFor({state:'detached'})
  assert.equal(await button(picker,'自分用のチェックリスト').count(),0)
  await button(picker,'キャンセル').click()
  await page.locator('#'+first).click()
  assert.ok((await page.locator('#editor').textContent()).includes('今週の準備'))
  assert.deepEqual(errors,[])
  console.log('PASS テンプレートの削除と元ページの維持')
}finally{
  await browser?.close()
  server.stdin.end('\n')
  await exited
}
