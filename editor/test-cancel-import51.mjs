// 通信応答が中止より遅くても、タブ・本文・履歴を更新しないことを隔離Edgeで確認。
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
  const page=await browser.newPage({reducedMotion:'reduce'})
  page.setDefaultTimeout(12000)
  const errors=[],cancelled=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('request',request=>{
    if(request.url().endsWith('/api/import-cancel'))cancelled.push(request.postDataJSON().importId)
  })
  await page.goto(url)
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='未入力')
  const tabs=page.locator('.document-tab')
  const original=await tabs.count()
  const open=async()=>{
    await page.keyboard.press('Control+o')
    await page.locator('#import-dialog input[type=file]').setInputFiles({
      name:'試験.xlsx',mimeType:'application/octet-stream',buffer:Buffer.from('test')
    })
  }
  const input={kind:'markdown',name:'変換結果',text:'# 変換結果\n\n本文'}
  const late=async(endpoint,trigger,stop)=>{
    let release,job
    const waiting=new Promise(resolve=>release=resolve)
    const pattern='**/api/'+endpoint
    await page.route(pattern,async route=>{
      job=route.request().postDataJSON().importId
      await waiting
      await route.fulfill({json:endpoint==='import'?input:{...input,converted:true,ticket:'late-ticket'}})
    },{times:1})
    const pending=page.waitForRequest(pattern)
    await trigger()
    await pending
    const button=page.locator('#cancel-import')
    await button.waitFor()
    assert.match(await page.locator('#notice-text').textContent(),/Excelを読み取り中/)
    const finished=page.waitForResponse(pattern)
    if(stop){
      const reply=page.waitForResponse('**/api/import-cancel')
      await button.click()
      assert.equal((await reply).status(),200)
      assert.equal(cancelled.at(-1),job)
    }else await page.locator('#notice-close').click()
    await page.locator('#notice').waitFor({state:'hidden'})
    release()
    await finished
    await page.locator('#import-dialog').waitFor({state:'detached'})
  }
  await late('import',open,true)
  const cleanup=page.waitForRequest('**/api/external-remember')
  await late('external-open',()=>page.evaluate(()=>{
    const dataTransfer=new DataTransfer()
    dataTransfer.items.add(new File(['test'],'試験.xlsx'))
    document.body.dispatchEvent(new DragEvent('drop',{dataTransfer,bubbles:true,cancelable:true}))
  }),true)
  assert.equal((await cleanup).postDataJSON().cancel,true)
  assert.equal(await tabs.count(),original)
  await late('import',open,false)
  await page.locator('.page-title').filter({hasText:'変換結果'}).waitFor()
  assert.equal(cancelled.length,2)
  assert.deepEqual(errors,[])
  console.log('PASS: cancel picker/drop, discard late replies and history, close notification without cancelling')
}finally{
  await browser?.close()
  server.stdin.end('\n')
  await exited
}
