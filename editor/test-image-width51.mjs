import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'

const server=spawn(process.env.POTION_PYTHON||'python',['../scripts/test_server.py'],{stdio:['pipe','pipe','inherit'],windowsHide:true})
const exited=once(server,'exit')
let browser
try{
  const {url}=JSON.parse((await once(server.stdout,'data'))[0])
  browser=await chromium.launch({channel:'msedge',headless:true})
  const page=await browser.newPage({viewport:{width:1500,height:970},reducedMotion:'reduce'})
  page.setDefaultTimeout(8000)
  await page.goto(url)
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='未入力')
  await page.locator('.tiptap p').click()
  await page.locator('#image-file').setInputFiles('../assets/potion-purple-48.png')
  const figure=page.locator('.tiptap > .image-block')
  const saved=()=>page.waitForFunction(()=>document.querySelector('#status').textContent==='保存済み')
  await figure.locator('img').waitFor()
  await saved()
  const original=await figure.locator('img').getAttribute('src')
  const bounds=()=>figure.evaluate(el=>{
    const area=document.getElementById('scroll'),left=area.getBoundingClientRect().left
    const text=el.parentElement.getBoundingClientRect(),image=el.getBoundingClientRect()
    return {pane:area.clientWidth,start:left,end:left+area.clientWidth,overflow:area.scrollWidth-area.clientWidth,
      body:text.width,right:text.right,width:image.width,x:image.x}
  })
  assert.equal((await bounds()).width,48)
  assert.equal(await page.locator('#paper.wide').count(),0)
  const drag=async x=>{
    const handle=figure.locator('.resize-handle')
    await handle.scrollIntoViewIfNeeded()
    const grip=await handle.boundingBox()
    await page.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2)
    await page.mouse.down()
    await page.mouse.move(x,grip.y+grip.height/2,{steps:8})
    await page.mouse.up()
    await saved()
  }
  await drag((await bounds()).end)
  const large=await bounds()
  assert.ok(large.width>large.body && Math.abs(large.width-large.pane)<1,JSON.stringify(large))
  assert.ok(large.x>=large.start && large.x+large.width<=large.end)
  await figure.hover()
  const controls=page.locator('#handles.over-image')
  await controls.waitFor()
  assert.ok((await controls.boundingBox()).x>large.start)
  await controls.locator('#drag-block').click()
  await page.locator('#menu.block-panel').waitFor()
  await page.keyboard.press('Escape')
  await page.reload()
  await saved()
  assert.equal((await bounds()).width,large.width)
  await page.setViewportSize({width:940,height:970})
  await page.waitForFunction(()=>document.querySelector('.image-block').offsetWidth<=document.querySelector('#scroll').clientWidth)
  assert.equal((await bounds()).overflow,0)
  await page.setViewportSize({width:1500,height:970})
  await page.waitForFunction(w=>document.querySelector('.image-block').offsetWidth===w,Math.round(large.width))
  await figure.hover()
  await figure.getByRole('button',{name:'右揃え'}).click()
  await drag(large.right-360)
  const small=await bounds()
  assert.ok(small.width<small.body && Math.abs(small.x+small.width-small.right)<1)
  await drag(large.start)
  assert.equal((await bounds()).width,large.width)
  assert.equal(await figure.locator('img').getAttribute('src'),original)
  await page.evaluate(()=>{
    const image=noteEditor.getJSON().content.find(n=>n.type==='image')
    noteEditor.commands.insertContentAt(noteEditor.state.doc.content.size,{type:'columns',content:[
      {type:'column',content:[image]},{type:'column',content:[{type:'paragraph'}]}]})
  })
  assert.ok(await page.locator('.potion-column .image-block').evaluate(el=>el.offsetWidth<=el.parentElement.clientWidth))
  console.log('PASS: image drag, reload, window resize, right alignment and column limits',large)
}finally{
  await browser?.close()
  server.stdin.end('\n')
  await exited
}
