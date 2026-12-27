// タブを閉じるショートカットが編集内容やほかのタブを失わないことを確認する。
import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import path from 'node:path'
import assert from 'node:assert/strict'

const server=spawn(process.env.POTION_PYTHON||'python',[path.resolve('../scripts/test_server.py')],
  {stdio:['pipe','pipe','inherit']})
const exited=once(server,'exit')
let browser
try{
  const [data]=await once(server.stdout,'data')
  browser=await chromium.launch({channel:'msedge',headless:true})
  const context=await browser.newContext({reducedMotion:'reduce'})
  const page=await context.newPage(),errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  try{await page.goto(JSON.parse(data).url)}catch{throw Error('試験画面を開けませんでした。')}
  const tabs=page.locator('#tabs .tab-select')
  const title=page.locator('#editor .page-title')
  const current=()=>page.locator('#tabs [aria-selected=true]').getAttribute('id')
  const status=text=>page.waitForFunction(s=>document.querySelector('#status').textContent===s,text)
  async function write(text){
    await status('未入力')
    await title.click()
    await page.keyboard.insertText(text)
  }
  await write('残すページ')
  await page.keyboard.press('Control+s')
  await status('保存済み')
  const first=await current()
  await page.locator('#new-tab').click()
  await page.locator('#auto-save').uncheck()
  await write('編集中のページ')
  await status('未保存の変更')
  const selected=await current()

  await page.locator('#settings').click()
  await page.locator('.settings-dialog').waitFor()
  await page.keyboard.press('Control+w')
  assert.ok(await page.locator('.settings-dialog').isVisible())
  await page.keyboard.press('Escape')
  await page.locator('.settings-dialog').waitFor({state:'detached'})
  await title.click()
  for(const extra of [{repeat:true},{isComposing:true}]){
    const prevented=await title.evaluate((el,extra)=>!el.dispatchEvent(new KeyboardEvent('keydown',
      {bubbles:true,cancelable:true,key:'w',ctrlKey:true,...extra})),extra)
    assert.equal(prevented,true)
  }
  assert.equal(await current(),selected)
  assert.equal(await tabs.count(),2)

  // 自動保存オフでも×と同じ経路で保存を試み、失敗したタブを本文ごと戻す。
  await context.route('**/api/save',route=>route.fulfill({status:500,json:{error:'試験用の保存失敗'}}),{times:1})
  await page.keyboard.press('Control+w')
  await page.locator('#notice-text').getByText(/閉じたページを保存できなかった/).waitFor()
  assert.equal(await current(),selected)
  assert.equal(await title.textContent(),'編集中のページ')
  const saved=context.waitForEvent('response',r=>r.url().endsWith('/api/save')&&r.ok())
  await page.keyboard.press('Control+w')
  await saved
  await page.waitForFunction(()=>document.querySelectorAll('#tabs .tab-select').length===1)
  assert.equal(await current(),first)
  assert.equal(await title.textContent(),'残すページ')
  await page.locator('#pages').getByText('編集中のページ',{exact:true}).click()
  await status('保存済み')
  assert.equal(await title.textContent(),'編集中のページ')
  await page.keyboard.press('Control+Alt+w')
  assert.equal(await current(),first)
  await page.keyboard.press('Control+w')
  await status('未入力')
  assert.equal(await tabs.count(),1)
  assert.notEqual(await current(),first)
  assert.deepEqual(errors,[])
  console.log('PASS Ctrl+W の長押し・変換中・ダイアログ保護、失敗時復帰と再保存、旧キー、最後のタブ')
}finally{
  await browser?.close()
  server.stdin.end('\n')
  await exited
}
