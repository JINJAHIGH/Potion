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

  // タブ名の枠内に×があり、本文を編集中でも選択中の×は見える。
  await page.locator('#new-tab').click()
  const longTitle='会議の議事録と翌週の進行予定についての長いページ名'
  await write(longTitle)
  await status('未保存の変更')
  const other=page.locator('.document-tab').first(),active=page.locator('.document-tab').last()
  const otherClose=other.locator('.tab-close'),activeClose=active.locator('.tab-close')
  const visibility=button=>button.evaluate(b=>[getComputedStyle(b).opacity,getComputedStyle(b).pointerEvents])
  assert.deepEqual(await visibility(activeClose),['1','auto'])
  assert.deepEqual(await visibility(otherClose),['0','none'])
  for(const width of [1280,330]){
    await page.setViewportSize({width,height:760})
    const [name,state,close]=await active.evaluate(tab=>
      [...tab.children].map(child=>child.getBoundingClientRect().toJSON()))
    assert.ok(close.x>name.x&&close.x+close.width<=name.x+name.width)
    assert.ok(close.y>=name.y&&close.y+close.height<=name.y+name.height)
    assert.ok(state.right<=close.left,JSON.stringify({width,name,state,close}))
    assert.equal(close.width,24)
    assert.equal(close.height,24)
    assert.ok(await tabs.last().evaluate(b=>b.scrollWidth>b.clientWidth&&getComputedStyle(b).textOverflow==='ellipsis'))
  }
  await tabs.first().hover()
  assert.deepEqual(await visibility(otherClose),['1','auto'])
  const fill=()=>tabs.first().evaluate(b=>getComputedStyle(b).backgroundColor)
  const hover=await fill()
  assert.notEqual(hover,'rgba(0, 0, 0, 0)')
  await otherClose.hover()
  assert.equal(await fill(),hover)
  assert.notEqual(await otherClose.evaluate(b=>getComputedStyle(b).backgroundColor),hover)
  const keep=await current()
  await otherClose.click()
  await page.waitForFunction(()=>document.querySelectorAll('#tabs .tab-select').length===1)
  assert.equal(await current(),keep)
  assert.equal(await title.textContent(),longTitle)
  await activeClose.click()
  await status('未入力')
  assert.equal(await tabs.count(),1)
  console.log('PASS タブ枠内の×、未保存印、長い名前の省略、選択を保ったまま別のタブを閉じる操作')
  await page.setViewportSize({width:1280,height:760})
  await page.locator('#pages').getByText('残すページ',{exact:true}).click()
  await status('保存済み')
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
