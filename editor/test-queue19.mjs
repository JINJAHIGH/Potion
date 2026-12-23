import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'
import path from 'node:path'
const child=spawn('python',[path.resolve('../scripts/test_server.py')],{stdio:['pipe','pipe','inherit']})
let browser
try{
 const [data]=await once(child.stdout,'data'),session=JSON.parse(data.toString())
 browser=await chromium.launch({channel:'msedge',headless:true})
 const page=await browser.newPage({viewport:{width:1400,height:1000}});page.setDefaultTimeout(30000)
 const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept())
 await page.goto(session.url);await page.waitForFunction(()=>document.querySelector('#status').textContent==='未入力')
 const ids=[]
 for(const name of ['A','B','C']){
  if(ids.length)await page.locator('#new-tab').click()
  await page.locator('.page-title').click();await page.keyboard.insertText(name)
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='保存済み')
  ids.push((await page.locator('.tab-select[aria-selected=true]').getAttribute('id')).slice(4))
 }
 await page.waitForTimeout(1200)
 let release,arrived;const gate=new Promise(r=>release=r),received=new Promise(r=>arrived=r);let count=0
 await page.route('**/api/delete',async route=>{if(count++===0){arrived();await gate;await route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({error:'試験用の削除失敗'})})}else await route.continue()})
 const remove=async id=>{await page.locator(`#pages .page-row[data-id="${id}"]`).click({button:'right'});await page.keyboard.press('d')}
 await remove(ids[0]);await received
 await remove(ids[1]);assert.equal(await page.locator(`#pages .page-row[data-id="${ids[1]}"]`).count(),0)
 await page.locator('#new-tab').click();await page.locator('.page-title').click();await page.keyboard.insertText('削除待ちでも入力');assert.match(await page.locator('.page-title').innerText(),/削除待ちでも入力/)
 release();await page.locator(`#pages .page-row[data-id="${ids[0]}"]`).waitFor();await page.waitForFunction(()=>!document.querySelector('#notice-text').textContent.includes('読み込み'))
 await page.waitForTimeout(3500);assert.equal(await page.locator(`#pages .page-row[data-id="${ids[1]}"]`).count(),0)
 await page.locator('#tab-'+ids[2]).click();await page.evaluate(()=>noteEditor.commands.setContent({type:'doc',content:[{type:'pageTitle'},{type:'paragraph'}]}))
 await page.locator('#new-tab').click();await page.waitForTimeout(5000);assert.equal(await page.locator(`#pages .page-row[data-id="${ids[2]}"]`).count(),0)
 assert.deepEqual(errors,[]);console.log('PASS queued deletion, rollback, interactive creation, empty-page deletion')
}finally{await browser?.close();child.stdin.end('\n');await once(child,'exit')}
