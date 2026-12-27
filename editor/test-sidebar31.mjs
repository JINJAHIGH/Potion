import assert from 'node:assert/strict'

// 一時保管庫で、ページと最近の履歴がある状態から実行する。
export async function checkSidebar(page) {
  const pin=page.locator('#sidebar-pin'),sidebar=page.locator('#sidebar')
  const state=()=>page.locator('#workspace').evaluate(el=>({
    collapsed:el.classList.contains('sidebar-collapsed'),
    preview:el.classList.contains('sidebar-preview'),
    pinned:el.classList.contains('sidebar-pinned'),
    left:document.querySelector('#main-pane').getBoundingClientRect().left
  }))
  const settled=()=>page.waitForFunction(()=>!document.querySelector('#sidebar').getAnimations().length)
  const away=()=>page.mouse.move(900,180)
  const enter=()=>page.mouse.move(32,24)
  const spacing=()=>sidebar.evaluate(side=>{
    const height=selector=>side.querySelector(selector).getBoundingClientRect().height
    return [parseFloat(getComputedStyle(side.querySelector('.sidebar-scroll')).rowGap),
      height('#new-page'),height('#pages .page-row'),height('#settings')]
  })

  await away()
  await settled()
  const full=await spacing()
  for(const fraction of [.3,.7]){
    const sample=await sidebar.evaluate((side,fraction)=>{
      const scroll=side.querySelector('.sidebar-scroll'),button=side.querySelector('#sidebar-pin')
      const gap=()=>parseFloat(getComputedStyle(scroll).rowGap)
      const start=gap()
      button.click()
      const animation=scroll.getAnimations().find(a=>a.transitionProperty==='row-gap')
      animation.pause()
      animation.currentTime=animation.effect.getTiming().duration*fraction
      const before=gap()
      button.click()
      return {start,before,after:gap()}
    },fraction)
    assert.ok(sample.before<sample.start&&sample.before>3&&Math.abs(sample.before-sample.after)<.1)
    await settled()
  }

  await pin.click()
  await away()
  await settled()
  const closed=await state()
  assert.ok(closed.collapsed&&!closed.pinned&&!closed.preview)
  const compact=await spacing()
  assert.ok(compact.every((size,i)=>size<full[i]),JSON.stringify({full,compact}))
  const box=await sidebar.boundingBox()
  assert.ok((await pin.boundingBox()).y<(await page.locator('.brand img').boundingBox()).y)
  const centers=await sidebar.locator('.brand img,button svg:visible').evaluateAll(items=>
    items.map(item=>{const r=item.getBoundingClientRect();return r.x+r.width/2}))
  assert.ok(centers.length>=7&&centers.every(center=>Math.abs(center-box.x-box.width/2)<=1),String(centers))
  assert.equal(await page.locator('#pages').evaluate(el=>getComputedStyle(el,'::-webkit-scrollbar').width),'4px')

  // 短い通過で開かない。横切った後の再進入では最初から計り直す。
  await enter()
  await page.waitForTimeout(140)
  await away()
  await page.waitForTimeout(350)
  assert.deepEqual(await state(),closed)
  await enter()
  await page.waitForTimeout(180)
  assert.deepEqual(await state(),closed)
  await page.locator('#workspace.sidebar-preview').waitFor()
  await settled()
  const preview=await state()
  assert.ok(preview.preview&&!preview.pinned&&!preview.collapsed)
  assert.ok((await sidebar.boundingBox()).width>box.width)
  assert.equal(preview.left,closed.left)
  assert.deepEqual(await spacing(),full)

  await away()
  await page.waitForTimeout(320)
  assert.deepEqual(await state(),preview)
  await page.mouse.move(180,130)
  await page.waitForTimeout(300)
  assert.deepEqual(await state(),preview)
  await away()
  await page.locator('#workspace.sidebar-collapsed').waitFor()
  await settled()
  assert.deepEqual(await state(),closed)
  assert.deepEqual(await spacing(),compact)

  await enter()
  await page.locator('#workspace.sidebar-preview').waitFor()
  await page.keyboard.press('Escape')
  await page.waitForTimeout(360)
  assert.deepEqual(await state(),closed)
  await away()
  await enter()
  await page.locator('#workspace.sidebar-preview').waitFor()
  await pin.click()
  await away()
  await page.waitForTimeout(600)
  const fixed=await state()
  assert.ok(fixed.pinned&&!fixed.preview&&!fixed.collapsed&&fixed.left>closed.left)

  await page.emulateMedia({reducedMotion:'reduce'})
  await pin.click()
  assert.equal(await sidebar.evaluate(el=>getComputedStyle(el).transitionDuration),'0s')
  assert.deepEqual(await spacing(),compact)
  await pin.click()
  assert.deepEqual(await state(),fixed)
  await page.emulateMedia({reducedMotion:null})
  console.log('PASS: sidebar spacing and reversal, centering, delayed preview, re-entry, Escape, pinning, reduced motion', {full,compact})
}
