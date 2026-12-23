import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import path from 'node:path'
import assert from 'node:assert/strict'
const root=path.resolve('..'),child=spawn(process.env.POTION_PYTHON || 'python',[path.join(root,'scripts/test_server.py')],{stdio:['pipe','pipe','inherit']})
let browser,page
try{
 const [data]=await once(child.stdout,'data'),session=JSON.parse(data)
 browser=await chromium.launch({channel:'msedge',headless:true});const context=await browser.newContext({permissions:['clipboard-read','clipboard-write'],viewport:{width:1280,height:900}});page=await context.newPage();page.setDefaultTimeout(15000)
 const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(session.url);const saved=()=>page.waitForFunction(()=>document.querySelector('#status').textContent==='保存済み');await page.waitForFunction(()=>document.getElementById('status').textContent==='未入力')
 await page.locator('.tiptap p').click();await page.keyboard.insertText('文字');await page.keyboard.press('Control+a');await page.keyboard.press('Control+b');await page.keyboard.press('Control+c')
 const clip=await page.evaluate(async()=>{const [item]=await navigator.clipboard.read();return {text:await (await item.getType('text/plain')).text(),html:await (await item.getType('text/html')).text()}});assert.match(clip.html,/<strong>/);assert.match(clip.text,/\*\*/)
 await page.locator('#image-file').setInputFiles(path.join(root,'assets/potion-purple-48.png'));await page.locator('.image-block img').waitFor();await saved()
 const copied=await page.evaluate(()=>Note.clipboardContent(true));assert.ok(!copied.html.includes('base64'));assert.match(copied.markdown,/\[画像:/)
 await page.locator('.image-block').hover();await page.locator('.image-actions button').filter({hasText:'右揃え'}).click();await saved();assert.equal(await page.locator('.image-block').getAttribute('data-align'),'right')
 const before=await page.locator('.image-block').boundingBox(),handle=await page.locator('.resize-handle').boundingBox();await page.mouse.move(handle.x+3,handle.y+10);await page.mouse.down();await page.mouse.move(handle.x-40,handle.y+10,{steps:10});await page.mouse.up();await saved();const after=await page.locator('.image-block').boundingBox();assert.ok(after.width>before.width)
 // リンク参照の選択結果は模擬。元ファイル選択は実画面で別途確認する。
 await page.route('**/api/image-reference',async route=>route.fulfill({json:{key:'potion-file:'+'a'.repeat(32),reference:'C:\\Images\\sample.png',width:48,uri:await page.evaluate(()=>Object.values(JSON.parse(Note.snapshot()).assets)[0])}}))
 await page.evaluate(()=>{const end=noteEditor.state.doc.content.size;noteEditor.commands.insertContentAt(end,{type:'paragraph'});noteEditor.commands.focus('end')});await page.locator('.tiptap > p').last().click();await page.keyboard.insertText('/image');await page.locator('#menu .menu-item').filter({hasText:'PNG・JPEG'}).click();await page.locator('#menu .menu-item').filter({hasText:'画像ファイルを参照'}).click();await page.waitForFunction(()=>noteEditor.getJSON().content.filter(n=>n.type==='image').length===2);await saved()
 const linkCopy=await page.evaluate(()=>Note.clipboardContent(true));assert.match(linkCopy.html,/C:\\Images\\sample.png/);assert.ok(!linkCopy.html.includes('base64'))
 await page.evaluate(()=>{noteEditor.commands.insertContentAt(noteEditor.state.doc.content.size,{type:'paragraph'});noteEditor.commands.focus('end')});await page.locator('.tiptap > p').last().click();await page.keyboard.insertText('/2列');await page.locator('#menu .menu-item').filter({hasText:'2列'}).click();await page.locator('.potion-column').first().waitFor();assert.equal(await page.locator('.potion-column').count(),2)
 await page.locator('.potion-column').first().locator('p').click();await page.keyboard.insertText('左の列');await page.locator('.potion-column').nth(1).locator('p').click();await page.keyboard.insertText('右の列');await saved()
 await page.locator('.potion-column').first().locator('p').click();await page.keyboard.press('End');await page.keyboard.press('Enter');await page.keyboard.insertText('移動する列ブロック');await saved()
 await page.locator('.potion-column').first().locator('p').last().hover();await page.locator('#drag-block').dragTo(page.locator('.potion-column').nth(1).locator('p').first(),{sourcePosition:{x:5,y:5},targetPosition:{x:30,y:10}});await saved();assert.match(await page.locator('.potion-column').nth(1).innerText(),/移動する列ブロック/)
 const snapshot=await page.evaluate(()=>Note.snapshotFor(document.querySelector('.document-tab').dataset.id));await page.reload();await saved();assert.match(await page.locator('.potion-column').first().innerText(),/左の列/);assert.match(await page.locator('.potion-column').nth(1).innerText(),/右の列/)
 const reloaded=await page.evaluate(()=>Note.snapshotFor(document.querySelector('.document-tab').dataset.id));assert.deepEqual(reloaded.document,snapshot.document);assert.deepEqual(reloaded.assets,snapshot.assets)
 await page.locator('.columns-block').hover();await page.getByRole('button',{name:'列を解除'}).click();assert.equal(await page.locator('.potion-column').count(),0);await page.keyboard.press('Control+z');assert.equal(await page.locator('.potion-column').count(),2)
 await page.screenshot({path:path.join(root,'output/layout-editor.png')});assert.deepEqual(errors,[]);console.log('PASS: rich clipboard, image placeholder/path, alignment/drag sizing, columns/edit/reload/undo')
}catch(error){if(page){console.error(await page.locator('#notice').textContent());await page.screenshot({path:path.join(root,'output/layout-failure.png')})}throw error}
finally{if(browser)await browser.close();child.stdin.end('\n');await once(child,'exit')}
