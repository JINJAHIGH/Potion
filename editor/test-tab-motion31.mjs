// 試験用の一時保管庫と隔離Edgeでタブの動作を確認する。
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
  const page=await browser.newPage({viewport:{width:1320,height:840},reducedMotion:'no-preference'})
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await page.goto(session.url)
  const tabs=page.locator('.document-tab'),names=()=>page.locator('.tab-select').allTextContents()
  const ready=()=>page.waitForFunction(()=>document.getElementById('status').textContent==='未入力')
  const settled=()=>page.waitForFunction(()=>!document.querySelector('#tabs').getAnimations({subtree:true}).length)
  async function write(name){
    await ready()
    await page.locator('.page-title').click();await page.keyboard.insertText(name);await page.keyboard.press('Control+s')
    await page.waitForFunction(()=>document.getElementById('status').textContent==='保存済み')
  }
  await write('資料')
  for(const name of ['原稿','付録']){await page.locator('#new-tab').click();await write(name)}
  await settled()
  // 途中の位置を決めてから次を押すと、低速な環境でも同じ箇所で割り込める。
  for(const ratio of [.3,.7]){
    const closing=await page.evaluate(async ratio=>{
      const list=document.getElementById('tabs')
      document.getElementById('new-tab').click()
      for(let i=0;i<40&&list.querySelectorAll('.document-tab').length===3;i++)await Promise.resolve()
      const added=list.querySelectorAll('.document-tab')[3],motion=added.getAnimations()[0]
      motion.pause();motion.currentTime=motion.effect.getTiming().duration*ratio
      const before=Number(getComputedStyle(added).opacity)
      added.querySelector('.tab-close').click()
      const label=[...list.querySelectorAll('.tab-leaving')].at(-1)
      const after=Number(getComputedStyle(label).opacity)
      label.getAnimations()[0].finish()
      return {before,after,closed:!added.isConnected&&getComputedStyle(label).opacity==='0'}
    },ratio)
    assert.ok(closing.closed&&closing.before>0&&closing.before<1&&Math.abs(closing.before-closing.after)<.003)
    await page.locator('.tab-select').last().click();await settled()
    const sample=await page.evaluate(async ratio=>{
      const list=document.getElementById('tabs'),buttons=list.querySelectorAll('.tab-select')
      const x=()=>new DOMMatrixReadOnly(getComputedStyle(list,'::before').transform).m41
      const select=async button=>{
        button.click()
        for(let i=0;i<20&&button.getAttribute('aria-selected')!=='true';i++)await Promise.resolve()
      }
      const start=x()
      await select(buttons[0])
      const motion=list.getAnimations({subtree:true}).find(a=>a.transitionProperty==='transform'&&a.effect.pseudoElement==='::before')
      motion.pause();motion.currentTime=motion.effect.getTiming().duration*ratio
      const before=x()
      await select(buttons[1])
      return {start,before,after:x(),stable:buttons[1]===list.querySelector('[aria-selected=true]')}
    },ratio)
    assert.ok(sample.stable&&sample.before>0&&sample.before<sample.start)
    assert.ok(Math.abs(sample.before-sample.after)<1,'途中のハイライト位置を引き継ぐ')
    await settled()
    assert.equal(await page.locator('.page-title').textContent(),'原稿')
  }
  // 同一ウィンドウのドラッグで順序だけを変え、選択と本文は保持する。
  const from=await tabs.first().boundingBox(),to=await tabs.last().boundingBox()
  await page.mouse.move(from.x+20,from.y+16);await page.mouse.down()
  await page.mouse.move(to.x+to.width-36,to.y+16,{steps:12});await page.mouse.up();await settled()
  assert.deepEqual(await names(),['原稿','付録','資料'])
  assert.equal(await page.locator('.page-title').textContent(),'原稿')
  const order=await tabs.evaluateAll(items=>items.map(item=>item.dataset.id))
  const stored=page.waitForResponse(response=>{
    if(!response.url().endsWith('/api/preferences')||!response.ok())return false
    const patch=response.request().postDataJSON().patch
    return patch?.activeTab===order.at(-1)&&patch.tabs?.join()===order.join()
  })
  await page.locator('.tab-select').last().click()
  await stored
  await page.reload()
  await page.waitForFunction(()=>document.querySelectorAll('.tab-select')[1]?.title==='付録')
  await settled()
  assert.deepEqual(await names(),['原稿','付録','資料'])
  assert.equal(await page.locator('.page-title').textContent(),'資料')
  await page.setViewportSize({width:430,height:760})
  await page.waitForFunction(()=>{
    const list=document.getElementById('tabs'),active=list.querySelector('[aria-selected=true]').parentElement
    const pos=new DOMMatrixReadOnly(getComputedStyle(list,'::before').transform)
    return active.offsetTop>0&&Math.abs(pos.m42-active.offsetTop)<1&&Math.abs(pos.m41-active.offsetLeft)<1
  })
  await page.setViewportSize({width:1320,height:840})
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.locator('.tab-select').first().click()
  await page.locator('#new-tab').click();await ready()
  assert.equal(await page.locator('#tabs').evaluate(list=>list.getAnimations({subtree:true}).length),0)
  await tabs.last().locator('.tab-close').evaluate(button=>button.click())
  assert.deepEqual(await names(),['原稿','付録','資料'])
  assert.equal(await page.locator('.tab-leaving').count(),0)
  // 狭い画面で再起動しても保存していたタブは全件開き、選択ページを表示する。
  for(const name of ['調査','メモ','控え']){await page.locator('#new-tab').click();await write(name)}
  await page.setViewportSize({width:260,height:760})
  await page.reload()
  await page.waitForFunction(()=>document.querySelectorAll('.document-tab').length===6&&document.querySelectorAll('.tab-select')[4].title==='メモ')
  assert.deepEqual(await names(),['原稿','付録','資料','調査','メモ','控え'])
  const visible=()=>page.locator('#tabs').evaluate(list=>{
    const selected=list.querySelector('[aria-selected=true]').parentElement
    return list.clientHeight===71&&list.scrollWidth>list.clientWidth&&list.scrollHeight===list.clientHeight&&
      selected.offsetLeft>=list.scrollLeft-1&&selected.offsetLeft+selected.offsetWidth<=list.scrollLeft+list.clientWidth+1
  })
  assert.ok(await visible())
  await page.locator('.tab-select').last().press('Home')
  await page.waitForFunction(()=>document.querySelector('.page-title').textContent==='原稿')
  assert.ok(await visible())
  assert.deepEqual(errors,[])
  console.log('PASS: interruptible tab highlight, drag reorder, restored order, wrapped rows, reduced motion and narrow restoration')
}finally{
  if(browser)await browser.close()
  child.stdin.end('\n');await once(child,'exit')
}
