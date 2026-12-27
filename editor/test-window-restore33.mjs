// デスクトップで実行。隔離したEdgeアプリの実際のリサイズとWindowsの表示領域を調べる。
import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'
import path from 'node:path'

const server=spawn(process.env.POTION_PYTHON||'python',[path.resolve('../scripts/test_server.py'),'--window'],
  {stdio:['pipe','pipe','inherit']})
const exited=once(server,'exit')
let browser
const errors=[]
async function read(){
  const response=await Promise.race([once(server.stdout,'data'),exited.then(()=>null)])
  if(!response)throw Error('試験サーバーが終了しました。')
  return JSON.parse(response[0])
}
async function geometry(command='geometry'){
  const response=read()
  server.stdin.write(command+'\n')
  return await response
}
async function launch(){
  const {url}=await read()
  try{
    // 試験用の追加バーがあると高さが変わるので、本番と同じ枠とサンドボックスで実行する。
    browser=await chromium.launchPersistentContext('',{channel:'msedge',headless:false,viewport:null,chromiumSandbox:true,
      ignoreDefaultArgs:['--enable-automation'],args:['--app='+url]})
  }catch{throw Error('隔離Edgeのアプリ画面を起動できませんでした。')}
  const page=browser.pages().find(p=>p.url().startsWith(new URL(url).origin))
  assert.ok(page,'試験用アプリ画面を特定できませんでした。')
  page.setDefaultTimeout(8000)
  page.on('pageerror',e=>errors.push(e.message))
  await page.locator('#window-controls').waitFor()
  return page
}
try{
  const page=await launch()
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='未入力')
  const toggle=page.locator('#window-maximize')
  async function check(maximized){
    await page.locator(maximized?'#window-controls.maximized':'#window-controls:not(.maximized)').waitFor()
    // Edgeの遅延した再描画と画面側のサイズ通知が終わった状態で照合する。
    await page.waitForTimeout(550)
    const state=await geometry()
    assert.equal(state.maximized,maximized)
    assert.ok(state.bounds)
    const [window,view]=state.bounds
    assert.equal(state.kind,2)
    assert.equal(state.region[1],view[1]-window[1])
    assert.equal(state.inset,state.region[1])
    assert.equal(state.enabled,true)
    assert.deepEqual(state.hit,[false,true,true],'タブ上端で試験画面が始まり、1px上を除外している')
    return window
  }
  const normal=await check(false)
  for(let n=0;n<3;n++){
    const change=()=>n===2?page.locator('#window-controls').dblclick({position:{x:10,y:18}}):toggle.click()
    await change()
    await check(true)
    await change()
    await page.locator('#window-controls:not(.maximized)').waitFor()
    const restored=await geometry()
    assert.deepEqual(restored.hit,[false,true,true],'復元直後にタイトル領域が残っている')
    if(n===1){
      await page.waitForTimeout(180)
      assert.equal((await geometry('reset-region')).kind,0)
    }
    assert.deepEqual(await check(false),normal)
    await page.locator('#editor .page-title').click()
    await page.keyboard.insertText('復元')
    assert.equal(await page.locator('#editor .page-title').textContent(),'復元'.repeat(n+1))
  }
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='保存済み')
  await page.locator('#new-tab').click()
  await page.keyboard.press('Control+w')
  await page.waitForFunction(()=>document.querySelectorAll('#tabs .document-tab').length===1)
  assert.equal(await page.locator('#editor .page-title').textContent(),'復元'.repeat(3))
  const closed=page.waitForEvent('close')
  await page.locator('#window-close').click()
  await closed
  await browser.close()
  // 保存先だけを残し、EdgeとPython側の保管庫とサーバーをすべて作り直す。
  const reopening=launch()
  server.stdin.write('restart\n')
  const reopened=await reopening
  await reopened.waitForFunction(()=>document.querySelector('#status').textContent==='保存済み')
  assert.equal(await reopened.locator('#editor .page-title').textContent(),'復元'.repeat(3))
  assert.deepEqual((await geometry()).hit,[false,true,true])
  assert.deepEqual(errors,[])
  console.log('PASS 3回の最大化と復元、タイトル領域、本文入力と保存、Ctrl+W、終了後の再起動と復元')
}finally{
  await browser?.close()
  server.stdin.end('\n')
  await exited
}
