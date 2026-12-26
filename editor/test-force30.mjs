// 保存の失敗と切断を再現する。保管庫もダウンロードも試験の一時領域だけを使用する。
import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {readFile,readdir} from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'

const server=spawn(process.env.POTION_PYTHON||'python',[path.resolve('../scripts/test_server.py')],{stdio:['pipe','pipe','inherit']})
let browser
try{
  const [data]=await once(server.stdout,'data')
  let {url,root}=JSON.parse(data)
  browser=await chromium.launch({channel:'msedge',headless:true})
  const errors=[]
  const open=async(initial='未入力')=>{
    const view=await browser.newPage({reducedMotion:'reduce'})
    view.on('pageerror',e=>errors.push(e.message))
    await view.goto(url)
    await view.waitForFunction(status=>document.getElementById('status').textContent===status,initial)
    await view.evaluate(()=>{window.close=()=>window.testClosed=true})
    await view.locator('#auto-save').uncheck()
    return view
  }
  let page=await open()
  const edit=async(view,value)=>{
    await view.locator('.page-title').click()
    await view.keyboard.insertText(value)
    await view.waitForFunction(()=>document.getElementById('status').textContent==='未保存の変更')
  }
  const force=async(action,accept=true)=>{
    page.once('dialog',d=>accept?d.accept():d.dismiss())
    await page.locator('[data-force="'+action+'"]').click()
  }
  const menu=async()=>{
    await page.locator('#page-menu').click()
    await page.locator('#menu').getByText('強制実行…').click()
  }
  await edit(page,'退避用の原稿')
  await page.route('**/api/save',route=>route.fulfill({status:409,json:{error:'保存失敗'}}))
  await page.locator('#save').click()
  await page.locator('#notice-force').click()
  await force('tab',false)
  assert.equal(await page.locator('.page-title').textContent(),'退避用の原稿')
  await page.route('**/api/**',route=>route.abort())
  const downloaded=page.waitForEvent('download')
  await page.locator('#rescue').click()
  const download=await downloaded
  const copy=await readFile(await download.path(),'utf8')
  assert.deepEqual(JSON.parse(copy).document,await page.evaluate(()=>noteEditor.getJSON()))
  await force('restart')
  await page.getByText(/本体に要求を送れません/).waitFor()
  assert.equal(await page.evaluate(()=>window.testClosed),undefined)
  await page.locator('#connection-force').click()
  await force('tab')
  await page.waitForFunction(()=>document.getElementById('status').textContent==='未入力')
  assert.equal(await page.locator('.document-tab').count(),1)
  await page.unroute('**/api/**')
  await page.locator('#reconnect').click()
  const refreshed=page.waitForResponse('**/api/tree')
  await page.evaluate(text=>{
    const dataTransfer=new DataTransfer()
    dataTransfer.items.add(new File([text],'copy.potion.json',{type:'application/json'}))
    document.body.dispatchEvent(new DragEvent('drop',{dataTransfer,bubbles:true,cancelable:true}))
  },copy)
  await page.waitForFunction(()=>document.querySelector('.page-title')?.textContent==='退避用の原稿')
  await refreshed
  await menu();await force('tab')
  await page.waitForFunction(()=>document.getElementById('status').textContent==='未入力')
  console.log('PASS: cancel, disconnected download, offline restart failure, force close tab, reopen .potion.json')
  const offline=await open()
  await edit(offline,'接続のない画面')
  await offline.route('**/api/**',route=>route.abort())
  await offline.locator('#page-menu').click()
  await offline.locator('#menu').getByText('強制実行…').click()
  offline.once('dialog',dialog=>dialog.accept())
  await offline.locator('[data-force="window"]').click()
  await offline.waitForFunction(()=>window.testClosed)
  assert.equal(await offline.evaluate(()=>window.dispatchEvent(new Event('beforeunload',{cancelable:true}))),true)
  await offline.unroute('**/api/**')
  await offline.close()
  const other=await open()
  await edit(other,'別画面に残す原稿')
  await edit(page,'破棄する原稿')
  await menu();await force('restart')
  await Promise.all([page,other].map(view=>view.waitForFunction(()=>window.testClosed)))
  const files=(await readdir(path.join(root,'pages'))).filter(file=>file.endsWith('.potion.json'))
  assert.equal(files.length,1)
  assert.match(await readFile(path.join(root,'pages',files[0]),'utf8'),/別画面に残す原稿/)
  assert.deepEqual(errors,[])
  console.log('PASS: force restart skips edits in the initiating window only')
  await page.close();await other.close()
  const restarted=once(server.stdout,'data')
  server.stdin.write('restart\n')
  const [session]=await restarted
  url=JSON.parse(session).url
  page=await open('保存済み')
  await edit(page,'追加分')
  await page.route('**/api/exit-ready',route=>route.abort(),{times:1})
  await menu();await force('exit')
  await page.locator('#notice-force').waitFor()
  assert.ok(await page.evaluate(()=>window.noteEditor.isEditable&&!window.testClosed))
  assert.match(await page.locator('.page-title').textContent(),/追加分/)
  // 破棄の許可は前回限り。通常の終了では保存を試み、失敗したら編集に戻る。
  await page.route('**/api/save',route=>route.fulfill({status:409,json:{error:'通常終了の保存失敗'}}))
  await page.locator('#page-menu').click()
  await page.locator('#menu').getByText('保存してPotionを終了').click()
  await page.waitForFunction(()=>window.noteEditor.isEditable&&document.getElementById('notice-text').textContent.includes('通常終了の保存失敗'))
  await page.locator('#notice-force').click();await force('exit')
  await page.waitForFunction(()=>window.testClosed)
  assert.doesNotMatch(await readFile(path.join(root,'pages',files[0]),'utf8'),/追加分/)
  assert.deepEqual(errors,[])
  console.log('PASS: failed acknowledgment keeps edits, normal exit retries save, confirmed force exit leaves original unchanged')
}finally{
  await browser?.close()
  server.stdin.end('\n')
  await once(server,'exit')
}
