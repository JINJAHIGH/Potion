// WebView2 のメッセージだけを隔離Edgeで模擬する。OSの枠やキーの横取りは別途実機で確認する。
import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import path from 'node:path'
import assert from 'node:assert/strict'

const child=spawn(process.env.POTION_PYTHON||'python',[path.resolve('../scripts/test_server.py')],{stdio:['pipe','pipe','inherit']})
const exited=once(child,'exit')
let browser
try{
  const [data]=await once(child.stdout,'data')
  browser=await chromium.launch({channel:'msedge',headless:true})
  const page=await browser.newPage({viewport:{width:1080,height:760},reducedMotion:'reduce'})
  const errors=[],edgeCalls=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{if(r.url().endsWith('/api/window'))edgeCalls.push(r.postDataJSON().action)})
  await page.addInitScript(()=>{
    window.calls=[]
    if(sessionStorage.getItem('native')!=='on')return
    const bridge=window.chrome.webview=new EventTarget()
    bridge.postMessage=action=>window.calls.push(action)
    window.receive=data=>bridge.dispatchEvent(new MessageEvent('message',{data}))
  })
  const ready=()=>page.waitForFunction(()=>document.getElementById('status').textContent==='未入力')
  const calls=()=>page.evaluate(()=>window.calls.splice(0))
  const state=maximized=>page.evaluate(maximized=>window.receive({type:'window',maximized}),maximized)
  const controls=page.locator('#window-controls'),resize=page.locator('#window-resize')
  try{await page.goto(JSON.parse(data).url)}catch{throw Error('試験画面を開けませんでした。')}
  await ready()
  assert.ok(await controls.isHidden())
  assert.deepEqual(await calls(),[])
  await page.evaluate(()=>sessionStorage.setItem('native','on'))
  await page.reload()
  await ready()
  assert.deepEqual(await calls(),['state'])
  assert.ok(await controls.isVisible()&&await resize.isHidden())
  await state(false)
  for(const width of [1080,420]){
    await page.setViewportSize({width,height:760})
    const close=await page.locator('#window-close').boundingBox()
    assert.equal(close.x+close.width,width)
    assert.equal(close.y,0)
    for(const y of [1,380,758])for(const x of [1,width/2,width-2]){
      if(x!==width/2||y!==380)await page.mouse.click(x,y)
    }
    assert.deepEqual(await calls(),['top-left','top','top-right','left','right','bottom-left','bottom','bottom-right'])
    assert.equal(await page.evaluate(()=>[document.elementFromPoint(4,4),document.elementFromPoint(innerWidth-5,innerHeight-5)]
      .some(node=>!!node.closest('#window-resize'))),false)
  }
  await page.setViewportSize({width:1080,height:760})
  await page.locator('#window-minimize').click()
  await page.getByRole('button',{name:'最大化',exact:true}).click()
  await state(true)
  await state('false')
  assert.ok(await resize.isHidden())
  await page.getByRole('button',{name:'元に戻す',exact:true}).waitFor()
  await controls.dblclick({position:{x:10,y:18}})
  await state(false)
  assert.ok(await resize.isVisible())
  const box=await controls.boundingBox()
  await page.mouse.move(box.x+8,18)
  await page.mouse.down()
  await page.mouse.move(box.x+22,25,{steps:4})
  await page.mouse.up()
  assert.deepEqual(await calls(),['minimize','toggle','toggle','move'])

  const tabs=page.locator('#tabs .document-tab')
  const title=page.locator('#editor .page-title')
  await title.click()
  await page.keyboard.insertText('復元後の本文')
  await page.keyboard.press('Control+s')
  await page.waitForFunction(()=>document.getElementById('status').textContent==='保存済み')
  await page.locator('#new-tab').click()
  await ready()
  const closeTab=()=>page.evaluate(()=>window.receive({type:'close-tab'}))
  await page.locator('#settings').click()
  await page.locator('.settings-dialog').waitFor()
  await closeTab()
  await page.keyboard.press('Escape')
  await page.locator('.settings-dialog').waitFor({state:'detached'})
  await page.evaluate(()=>{
    window.dispatchEvent(new Event('compositionstart'))
    window.receive({type:'close-tab'})
    window.dispatchEvent(new Event('compositionend'))
    window.dispatchEvent(new MessageEvent('message',{data:{type:'close-tab'}}))
  })
  assert.equal(await tabs.count(),2)
  await closeTab()
  await page.waitForFunction(()=>document.querySelectorAll('#tabs .document-tab').length===1)
  assert.equal(await title.textContent(),'復元後の本文')
  await page.locator('#new-tab').click()
  await ready()
  await page.keyboard.press('Control+w')
  await page.waitForFunction(()=>document.querySelectorAll('#tabs .document-tab').length===1)
  assert.equal(await title.textContent(),'復元後の本文')
  await page.locator('#window-close').click()
  await page.waitForFunction(()=>window.calls.includes('close'))
  assert.deepEqual(await calls(),['close'])
  assert.deepEqual(edgeCalls,[])
  assert.deepEqual(errors,[])
  console.log('PASS WebView2送受信の模擬、四辺と四隅、最大化・復元、編集、Ctrl+W、Edge枠制御の非呼出し')
}finally{
  await browser?.close()
  child.stdin.end('\n')
  await exited
}
