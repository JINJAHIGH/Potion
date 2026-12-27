// 一時保管庫を使用し、OSの書体一覧はWindowsで読み取りだけを行う。
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import path from 'node:path'
import {chromium} from 'playwright'

const server=spawn(process.env.POTION_PYTHON||'python',[path.resolve('../scripts/test_server.py')],{stdio:['pipe','pipe','inherit']})
const done=once(server,'exit')
let browser
try{
  const [data]=await once(server.stdout,'data')
  browser=await chromium.launch({channel:'msedge',headless:true})
  const page=await browser.newPage({viewport:{width:1210,height:800},colorScheme:'dark',reducedMotion:'no-preference'})
  const errors=[]
  let loads=0
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{if(r.url().endsWith('/api/settings')&&r.postDataJSON()?.action==='fonts')loads++})
  try{await page.goto(JSON.parse(data).url)}catch{throw Error('試験画面を開けませんでした。')}
  const wait=()=>page.waitForFunction(()=>document.querySelector('#status')?.textContent==='未入力')
  const hub=page.locator('.settings-hub')
  const open=async()=>{await page.locator('#settings').click();await hub.waitFor()}
  const tab=name=>hub.getByRole('tab',{name,exact:true}).click()
  const field=name=>hub.locator('[name="'+name+'"]')
  const closed=()=>hub.waitFor({state:'detached'})
  const capture=async name=>{
    if(!process.env.POTION_SETTINGS_CAPTURE)return
    if(name==='splash'||name==='colors')await page.waitForTimeout(320)
    await page.screenshot({path:path.resolve('../build/settings37-'+name+'.png')})
  }
  await wait()
  await open()
  assert.equal(await field('openExport').inputValue(),'folder')
  assert.equal(await field('launchAnimation').count(),0)
  await tab('外観')
  assert.equal(await field('theme').inputValue(),'system')
  assert.ok(await page.locator('body').evaluate(body=>body.classList.contains('dark')))
  assert.equal(await field('season').count(),0)
  assert.equal(await hub.locator('.settings-palette button').count(),10)
  await hub.locator('.settings-palette [aria-label=ティール]').click()
  await hub.locator('.settings-palette [aria-label=ティール][aria-pressed=true]').waitFor()
  await capture('colors')
  assert.equal(loads,0)
  if(process.platform==='win32'){
    const chooser=page.locator('.settings-font-picker')
    await field('uiFont').click()
    await chooser.locator('input').fill('ｓｅｇｏｅ')
    const segoe=chooser.getByRole('button',{name:'Segoe UI',exact:true})
    await segoe.waitFor()
    assert.equal(await chooser.getByRole('button',{name:'Arial',exact:true}).count(),0)
    await capture('fonts')
    await segoe.click()
    await field('textFont').click()
    await chooser.locator('input').fill('georgia')
    await chooser.getByRole('button',{name:'Georgia',exact:true}).waitFor()
    await page.keyboard.press('Enter')
    await chooser.waitFor({state:'detached'})
    assert.equal(loads,1)
    await field('textFont').click()
    await page.keyboard.press('Escape')
    await chooser.waitFor({state:'detached'})
    assert.ok(await hub.isVisible())
    console.log('PASS Windows書体の遅延取得・名前の絞り込み・キーボード選択')
  }
  await hub.getByRole('button',{name:'保存',exact:true}).click()
  await closed()
  await page.reload()
  await wait()
  assert.equal(await page.locator('body').evaluate(b=>b.style.getPropertyValue('--blue')),'#008074')
  if(process.platform==='win32'){
    assert.match(await page.locator('.tiptap').evaluate(b=>getComputedStyle(b).fontFamily),/^"?Georgia/)
    assert.match(await page.locator('body').evaluate(b=>b.style.getPropertyValue('--ui-font')), /^"Segoe UI"/)
  }
  console.log('PASS 既定値、アクセントカラー、画面と本文の書体を再読込')
  await open()
  await tab('Potion について')
  const trigger=hub.locator('#about-logo')
  assert.ok(await trigger.locator('.potion-bubble').first().evaluate(el=>getComputedStyle(el).animationName==='potion-bubble'))
  await trigger.click()
  await trigger.locator('.potion-splash').waitFor()
  await capture('splash')
  await trigger.click({clickCount:9})
  await hub.locator('.developer-unlock').waitFor()
  await capture('unlock')
  await hub.locator('.developer-unlock').waitFor({state:'detached'})
  await trigger.locator('.potion-splash').waitFor({state:'detached'})
  await capture('about')
  await tab('外観')
  await field('animations').uncheck()
  await tab('Potion について')
  await trigger.click({clickCount:5})
  await hub.locator('.developer-badge').waitFor({state:'hidden'})
  assert.equal(await trigger.locator('.potion-splash').count(),0)
  assert.equal(await trigger.locator('.potion-crest').first().evaluate(el=>getComputedStyle(el).animationName),'none')
  await page.keyboard.press('Escape')
  await closed()
  assert.deepEqual(errors,[])
  console.log('PASS 液面の揺れ、気泡、クリック時の噴き出し、開発モードのグリッチ、演出オフ')
}finally{
  await browser?.close()
  server.stdin.end('\n')
  await done
}
