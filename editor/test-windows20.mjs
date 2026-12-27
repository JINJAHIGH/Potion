import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'
import path from 'node:path'
const child=spawn('python',[path.resolve('../scripts/test_server.py')],{stdio:['pipe','pipe','inherit']})
let browser
try{
 const [startup]=await once(child.stdout,'data'),session=JSON.parse(startup.toString())
 browser=await chromium.launch({channel:'msedge',headless:true})
 const context=await browser.newContext({viewport:{width:1200,height:900}}),page=await context.newPage();page.setDefaultTimeout(30000)
 const errors=[];context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));page.on('pageerror',e=>errors.push(e.message))
 await page.goto(session.url);await page.waitForFunction(()=>document.querySelector('#status').textContent==='未入力')
 await page.locator('.page-title').click();await page.keyboard.insertText('ウィンドウ移動試験');await page.waitForFunction(()=>document.querySelector('#status').textContent==='保存済み')
 const id=(await page.locator('.tab-select[aria-selected=true]').getAttribute('id')).slice(4)
 await page.locator('#new-tab').click();await page.locator('.page-title').click();await page.keyboard.insertText('移動元に残す');await page.waitForFunction(()=>document.querySelector('#status').textContent==='保存済み');await page.locator('#tab-'+id).click()
 assert.ok(await page.locator('#tabs').evaluate(e=>e.scrollWidth<=e.clientWidth))
 await page.locator('.document-tab[data-id="'+id+'"]').click({button:'right'})
 const popupPromise=page.waitForEvent('popup');await page.getByRole('menuitem',{name:'別ウィンドウへ移動'}).click();const popup=await popupPromise;popup.setDefaultTimeout(30000)
 await popup.waitForFunction(()=>document.querySelector('.page-title')?.textContent==='ウィンドウ移動試験')
 await popup.waitForFunction(()=>document.querySelectorAll('.document-tab').length===1)
 await page.locator('#tab-'+id).waitFor({state:'detached'})
 assert.ok(await popup.locator('#tabs').evaluate(e=>e.scrollWidth<=e.clientWidth))
 await popup.locator('.tiptap p').last().click();await popup.keyboard.insertText('移動後の追記')
 // 別OSウィンドウをまたぐ実マウス操作ではなく、DataTransferイベントと実チャンネルの統合試験。
 const data=await popup.locator('.document-tab[data-id="'+id+'"]').evaluate(el=>{const data=new DataTransfer();el.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:data}));return data.getData('application/x-potion-tab')})
 // 転送先の本文を検査する前に移動元が閉じても、通知を取り逃がさない。
 await Promise.all([
  popup.waitForEvent('close'),
  page.locator('#tab-bar').evaluate((el,value)=>{const data=new DataTransfer();data.setData('application/x-potion-tab',value);el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:data}))},data),
  page.waitForFunction(()=>document.querySelector('#editor').textContent.includes('移動後の追記'))
 ])
 assert.equal(popup.isClosed(),true)
 assert.deepEqual(errors,[]);console.log('PASS detach popup, save-before-transfer, cross-window drop protocol and no horizontal overflow')
 // 移動元の保存に失敗したら移動元タブと本文を残す。
 const target=await context.newPage();await target.goto(session.url);await target.waitForFunction(()=>document.querySelector('#status').textContent==='保存済み')
 await target.locator('#new-tab').click()
 // 同じページが復元されていたら閉じ、転送を受け取れる状態にする。
 const existing=target.locator('.document-tab[data-id="'+id+'"]');if(await existing.count()){await existing.hover();await existing.locator('.tab-close').click()}
 // 保存Workerからの要求も捕捉し、失敗を実際に返したことを確認する。
 let failedSaves=0
 await context.route('**/api/save',route=>{failedSaves++;return route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({error:'試験用の保存失敗'})})})
 await page.locator('.tiptap p').last().click();await page.keyboard.insertText('失敗でも保持')
 const failed=await page.locator('.document-tab[data-id="'+id+'"]').evaluate(el=>{const data=new DataTransfer();el.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:data}));return data.getData('application/x-potion-tab')})
 await target.locator('#tab-bar').evaluate((el,value)=>{const data=new DataTransfer();data.setData('application/x-potion-tab',value);el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:data}))},failed)
 await target.waitForFunction(()=>document.querySelector('#notice-text').textContent.includes('保存できません'))
 assert.ok(failedSaves>0)
 await context.unroute('**/api/save')
 assert.equal(await page.locator('#tab-'+id).count(),1);assert.match(await page.locator('#editor').innerText(),/失敗でも保持/)
 assert.equal(await page.locator('.tiptap').getAttribute('contenteditable'),'true');console.log('PASS failed transfer restores editability and original tab')
 const single=await context.newPage();single.setDefaultTimeout(30000)
 await single.route('**/api/preferences',async route=>{const response=await route.fetch(),body=await response.json();await route.fulfill({response,json:{...body,tabs:[],activeTab:'',restoreTabs:false}})})
 await single.goto(session.url);await single.waitForFunction(()=>document.querySelector('#status').textContent==='保存済み')
 assert.equal(await single.locator('.document-tab').count(),1)
 await single.locator('.document-tab').click({button:'right'})
 const closed=single.waitForEvent('close',{timeout:0}).then(()=>true),detached=single.waitForEvent('popup')
 await single.getByRole('menuitem',{name:'別ウィンドウへ移動'}).click();const destination=await detached
 const outcome=await Promise.race([closed,single.waitForFunction(()=>document.querySelectorAll('.document-tab').length===0&&document.querySelector('#notice-text').textContent.includes('このウィンドウは閉じられます')).then(()=>false).catch(error=>{if(single.isClosed())return true;throw error})])
 await destination.waitForFunction(()=>document.querySelector('#status').textContent==='保存済み')
 if(!outcome&&!single.isClosed())assert.equal(await single.locator('.tiptap').getAttribute('contenteditable'),'false')
 console.log(outcome?'PASS last tab transfer closes original window':'PASS browser-restricted close keeps empty, non-editable window with close notice')
}finally{await browser?.close();child.stdin.end('\n');await once(child,'exit')}
