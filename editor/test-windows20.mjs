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
 assert.ok(await page.locator('#tabs').evaluate(e=>e.scrollWidth<=e.clientWidth))
 await page.locator('.document-tab[data-id="'+id+'"]').click({button:'right'})
 const popupPromise=page.waitForEvent('popup');await page.getByRole('menuitem',{name:'別ウィンドウへ移動'}).click();const popup=await popupPromise;popup.setDefaultTimeout(30000)
 await popup.waitForTimeout(4000);console.log('popup',await popup.locator('#status').innerText(),await popup.locator('#notice-text').innerText(),'source',await page.locator('#notice-text').innerText(),'errors',errors);await popup.waitForFunction(()=>document.querySelector('.page-title')?.textContent==='ウィンドウ移動試験')
 await page.locator('#tab-'+id).waitFor({state:'detached'})
 assert.ok(await popup.locator('#tabs').evaluate(e=>e.scrollWidth<=e.clientWidth))
 await popup.locator('.tiptap p').last().click();await popup.keyboard.insertText('移動後の追記')
 // 別OSウィンドウをまたぐ実マウス操作ではなく、DataTransferイベントと実チャンネルの統合試験。
 const data=await popup.locator('.document-tab[data-id="'+id+'"]').evaluate(el=>{const data=new DataTransfer();el.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:data}));return data.getData('application/x-potion-tab')})
 await page.locator('#tab-bar').evaluate((el,value)=>{const data=new DataTransfer();data.setData('application/x-potion-tab',value);el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:data}))},data)
 await page.waitForFunction(()=>document.querySelector('#editor').textContent.includes('移動後の追記'))
 await popup.locator('#tab-'+id).waitFor({state:'detached'})
 assert.deepEqual(errors,[]);console.log('PASS detach popup, save-before-transfer, cross-window drop protocol and no horizontal overflow')
 // 移動元の保存に失敗したら移動元タブと本文を残す。
 await page.route('**/api/save',route=>route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({error:'試験用の保存失敗'})}))
 await page.locator('.tiptap p').last().click();await page.keyboard.insertText('失敗でも保持')
 const failed=await page.locator('.document-tab[data-id="'+id+'"]').evaluate(el=>{const data=new DataTransfer();el.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:data}));return data.getData('application/x-potion-tab')})
 await popup.locator('#tab-bar').evaluate((el,value)=>{const data=new DataTransfer();data.setData('application/x-potion-tab',value);el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:data}))},failed)
 await popup.waitForFunction(()=>document.querySelector('#notice-text').textContent.includes('保存できません'))
 assert.equal(await page.locator('#tab-'+id).count(),1);assert.match(await page.locator('#editor').innerText(),/失敗でも保持/)
 assert.equal(await page.locator('.tiptap').getAttribute('contenteditable'),'true');console.log('PASS failed transfer restores editability and original tab')
}finally{await browser?.close();child.stdin.end('\n');await once(child,'exit')}
