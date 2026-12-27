// 一時ページにだけ入れた文字列が通信・個人設定・復旧データへ出ないことを確かめる。
import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'
import {readdir,readFile} from 'node:fs/promises'
import path from 'node:path'

const child=spawn(process.env.POTION_PYTHON||'python',[path.resolve('../scripts/test_server.py')],{stdio:['pipe','pipe','inherit']})
const done=once(child,'exit')
let browser
try{
  const [raw]=await once(child.stdout,'data')
  const session=JSON.parse(raw)
  browser=await chromium.launch({channel:'msedge',headless:true})
  const page=await browser.newPage({viewport:{width:1220,height:790},reducedMotion:'reduce'})
  const errors=[],leaks=[]
  const secret='local-only-37-fixture'
  page.on('pageerror',e=>errors.push(e.message))
  page.context().on('request',req=>{
    if(req.method()!=='POST')return
    const data=req.postData()||''
    if(data.includes(secret)||data.includes('private-'))leaks.push(new URL(req.url()).pathname)
  })
  const ready=value=>page.waitForFunction(s=>document.getElementById('status').textContent===s,value)
  const title=page.locator('#editor .page-title')
  const normal=page.locator('#tabs .document-tab:not(.temporary-tab)')
  const scratch=page.locator('#tabs .temporary-tab')
  const newTemporary=async()=>{
    await page.locator('#new-page-menu').click()
    await page.locator('#shared-menu [data-action=temporary]').click()
    await ready('閉じると破棄')
    await title.click()
    await page.keyboard.insertText(secret)
    await page.keyboard.press('Enter')
    await page.keyboard.insertText(secret+'-body')
  }
  async function checkFiles(){
    const files=await readdir(session.root,{recursive:true,withFileTypes:true})
    for(const file of files){
      if(!file.isFile()||file.name==='.workspace.lock')continue
      const data=await readFile(path.join(file.parentPath,file.name))
      assert.ok(!data.includes(secret)&&!data.includes('private-'),'一時ページが書き込まれています')
    }
    assert.deepEqual(leaks,[])
    assert.deepEqual(errors,[])
  }
  try{await page.goto(session.url)}catch{throw Error('試験サーバーに接続できませんでした。')}
  await ready('未入力')
  await title.click()
  await page.keyboard.insertText('通常ページ')
  await page.keyboard.press('Control+s')
  await ready('保存済み')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Control+Shift+k')
  await page.locator('#menu .menu-input').waitFor()
  assert.ok(await page.locator('#page-search').isHidden())
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+s')
  await ready('保存済み')
  await newTemporary()
  assert.ok(await scratch.locator('.private-icon').isVisible())
  assert.ok(await page.locator('#emoji .private-icon').isVisible())
  assert.equal(await page.title(),'一時ページ — Potion')
  for(const id of ['save','auto-save','page-share','page-link','page-favorite']){
    assert.ok(await page.locator('#'+id).isHidden(),id)
  }
  await page.keyboard.press('Control+s')
  await page.locator('#notice-text').getByText('一時ページは保存されません',{exact:false}).waitFor()
  await page.keyboard.press('Control+Shift+s')
  await page.locator('#page-menu').click()
  assert.doesNotMatch(await page.locator('#menu').textContent(),/共有ページにコピー|テンプレートとして保存|Ctrl\+S|複製|パスワード保護/)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(1800)
  await normal.locator('.tab-select').click()
  await ready('保存済み')
  assert.ok(await page.locator('#auto-save').isVisible())
  assert.ok(await page.locator('#auto-save').isChecked())
  assert.ok(!((await page.locator('#sidebar').textContent()).includes(secret)))
  await page.keyboard.press('Control+k')
  await page.locator('#search').fill(secret)
  await page.locator('#page-search-results').getByText('一致するページはありません').waitFor()
  await page.keyboard.press('Escape')
  await scratch.locator('.tab-select').click()
  assert.equal(await title.textContent(),secret)
  assert.ok((await page.locator('#editor').textContent()).includes(secret+'-body'))
  await checkFiles()
  console.log('PASS 一時ページのアイコン、保存操作の抑止、タブ切替、検索・履歴・通信・保管庫からの除外')
  await page.keyboard.press('Control+w')
  await scratch.waitFor({state:'detached'})
  await newTemporary()
  await page.reload()
  await ready('保存済み')
  assert.equal(await title.textContent(),'通常ページ')
  assert.equal(await scratch.count(),0)
  await checkFiles()
  await newTemporary()
  await page.evaluate(()=>{window.close=()=>{window.closedForTest=true};window.dispatchEvent(new CustomEvent('potion-action',{detail:'exit'}))})
  await page.waitForFunction(()=>window.closedForTest)
  await checkFiles()
  const restarted=once(child.stdout,'data')
  child.stdin.write('restart\n')
  const [next]=await restarted
  try{await page.goto(JSON.parse(next).url)}catch{throw Error('再起動した試験サーバーに接続できませんでした。')}
  await ready('保存済み')
  assert.equal(await title.textContent(),'通常ページ')
  assert.equal(await scratch.count(),0)
  await checkFiles()
  console.log('PASS Ctrl+W、再読み込み、終了要求後も一時ページの復元・復旧コピーなし')
}finally{
  await browser?.close()
  child.stdin.end('\n')
  await done
}
