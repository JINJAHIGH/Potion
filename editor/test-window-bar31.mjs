// Edge内でウィンドウ操作の送信先だけを置き換える。実際のOS操作は行わない。
import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import path from 'node:path'
import assert from 'node:assert/strict'

const child=spawn(process.env.POTION_PYTHON||'python',[path.resolve('../scripts/test_server.py')],{stdio:['pipe','pipe','inherit']})
let browser
try{
  const [data]=await once(child.stdout,'data'),session=JSON.parse(data.toString())
  browser=await chromium.launch({channel:'msedge',headless:true})
  const page=await browser.newPage({viewport:{width:1250,height:800}})
  const commands=[],errors=[]
  let maximized=false,enabled=true
  page.on('pageerror',error=>errors.push(error.message))
  await page.route('**/api/window',route=>{
    const {action}=route.request().postDataJSON()
    commands.push(action)
    if(action==='toggle')maximized=!maximized
    return route.fulfill({json:action==='prepare'?{title:'Potion · test'}:{enabled,maximized}})
  })
  const ready=()=>page.waitForFunction(()=>document.getElementById('status').textContent==='未入力')
  const controls=page.locator('#window-controls'),close=page.locator('#window-close')
  await page.goto(session.url);await ready()
  assert.deepEqual(commands,[])
  assert.ok(await controls.isHidden())

  await page.addInitScript(()=>{
    const match=window.matchMedia.bind(window)
    window.matchMedia=query=>query==='(display-mode: standalone)'?{matches:true}:match(query)
  })
  await page.reload();await ready();await controls.waitFor()
  assert.deepEqual(commands.slice(0,2),['prepare','attach'])
  assert.ok((await page.title()).endsWith(' — Potion'))
  for(const width of [1250,720,420]){
    await page.setViewportSize({width,height:800})
    const box=await close.boundingBox(),plus=await page.locator('#new-tab').boundingBox()
    assert.equal(box.x+box.width,width)
    assert.equal(box.y,0)
    assert.ok(plus.x+plus.width<(await page.locator('#window-minimize').boundingBox()).x)
    assert.ok(await page.locator('#tabs').evaluate(list=>list.scrollWidth<=list.clientWidth))
  }
  await page.setViewportSize({width:1250,height:800})
  await page.locator('#window-minimize').click()
  await page.getByRole('button',{name:'最大化',exact:true}).click()
  await page.getByRole('button',{name:'元に戻す',exact:true}).waitFor()
  assert.ok(await page.locator('#window-resize').isHidden())
  await page.locator('#tabs').dblclick({position:{x:420,y:16}})
  await page.getByRole('button',{name:'最大化',exact:true}).waitFor()
  await page.mouse.move(810,20)
  await page.mouse.down()
  await page.mouse.move(860,40,{steps:5})
  await page.mouse.up()
  // 空ページは離れると自動で閉じる。＋による切り替えを識別子で確認する。
  const active=()=>page.locator('.tab-select[aria-selected=true]').getAttribute('id')
  const original=await active()
  await page.locator('#new-tab').click()
  assert.notEqual(await active(),original)
  const selected=await active()
  const requested=page.waitForResponse(r=>r.url().endsWith('/api/window')&&r.request().postDataJSON().action==='close')
  await close.click();await requested
  assert.deepEqual(commands.filter(action=>action!=='state'),['prepare','attach','minimize','toggle','toggle','move','close'])
  assert.equal(await active(),selected)
  enabled=false
  await page.reload();await ready()
  assert.ok(await controls.isHidden())
  assert.deepEqual(errors,[])
  console.log('PASS window bar commands, drag region, title, narrow layouts and native fallback')
}finally{
  await browser?.close()
  child.stdin.end('\n');await once(child,'exit')
}
