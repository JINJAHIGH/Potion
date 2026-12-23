import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import path from 'node:path'
import assert from 'node:assert/strict'
const root=path.resolve('..'),child=spawn(process.env.POTION_PYTHON || 'python',[path.join(root,'scripts/test_server.py')],{stdio:['pipe','pipe','inherit']})
let browser,page
try{
 const [data]=await once(child.stdout,'data'),session=JSON.parse(data)
 browser=await chromium.launch({channel:'msedge',headless:true});page=await browser.newPage({viewport:{width:1280,height:900}});page.setDefaultTimeout(15000)
 const errors=[],emoji=[];page.on('pageerror',error=>errors.push(error.message));page.on('request',request=>{if(/emoji-\d+\.json/.test(request.url()))emoji.push(request.url())})
 await page.goto(session.url);const saved=()=>page.waitForFunction(()=>document.querySelector('#status').textContent==='保存済み');await page.waitForFunction(()=>document.getElementById('status').textContent==='未入力')
 await page.locator('#add-icon').click();await page.locator('.emoji-grid button').first().waitFor();assert.equal(emoji.length,1);assert.equal(await page.locator('.emoji-grid button').count(),120)
 await page.locator('.emoji-categories button[data-group="3"]').click();await page.locator('#emoji-group-3 button').first().waitFor();assert.equal(emoji.length,2);assert.ok(await page.locator('.emoji-grid button').count()<=120);await page.keyboard.press('Escape')
 page.once('dialog',dialog=>dialog.accept('試験フォルダ'))
 await page.locator('#sidebar .section-label').click({button:'right'});await page.locator('#sidebar-menu button').filter({hasText:'フォルダ作成'}).click();await page.locator('.folder-row').waitFor()
 await page.locator('.folder-row').click({button:'right'});await page.locator('#sidebar-menu button').filter({hasText:'ファイル作成'}).click();await page.waitForFunction(()=>document.querySelector('#status').textContent==='未入力')
 await page.locator('.page-title').click();await page.keyboard.insertText('フォルダ内ページ');await page.keyboard.press('Enter');await page.keyboard.insertText('元の本文');await saved()
 await page.locator('.folder-row').click();assert.equal(await page.locator('.page-row').count(),1);await page.locator('.folder-row').click();assert.equal(await page.locator('.page-row').count(),2)
 await page.locator('.tree-row[data-kind=page]').first().dragTo(page.locator('.tree-row[data-kind=folder]'));await page.waitForTimeout(700)
 await page.reload();await saved();assert.equal(await page.locator('.folder-row').count(),1)
 await page.locator('#page-menu').click();assert.deepEqual(await page.locator('#menu .menu-item strong').allTextContents(),['ページのコンテンツをコピー','複製','外観とレイアウト','取り込む','書き出す','保存','保存してPotionを終了'])
 await page.locator('#menu .menu-item').filter({hasText:'取り込む'}).click();await page.locator('#menu .menu-item').filter({hasText:/^HTML$/}).click()
 await page.locator('#import-dialog input[type=file]').setInputFiles({name:'local.html',mimeType:'text/html',buffer:Buffer.from('<h1>HTML取込</h1><p>新しい本文</p><img src="https://example.invalid/pixel">')})
 await page.locator('#import-dialog textarea').waitFor();assert.match(await page.locator('#import-dialog textarea').inputValue(),/新しい本文/)
 await page.locator('.tiptap p').first().click();await page.keyboard.press('End');await page.keyboard.insertText('編集中も保存');await saved()
 await page.getByRole('button',{name:'新しいページに追加',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.page-title').textContent==='HTML取込');await saved()
 assert.match(await page.locator('.tiptap').innerText(),/新しい本文/);assert.equal(await page.locator('.tiptap img').count(),0)
 await page.locator('#page-menu').click();await page.locator('#menu .menu-item').filter({hasText:'書き出す'}).click();page.once('dialog',dialog=>dialog.accept());await page.locator('#menu .menu-item').filter({hasText:/^HTML$/}).click();await page.waitForFunction(()=>document.querySelector('#notice-text').textContent.includes('.html'))
 const opened=[];await page.route('**/api/open-export',async route=>{opened.push(route.request().postDataJSON());await route.fulfill({json:{ok:true}})})
 await page.locator('#open-export-folder').click();await page.locator('#open-export-file').click();assert.deepEqual(opened.map(value=>value.target),['folder','file']);assert.ok(opened.every(value=>value.exportId&&!value.path))
 const count=await page.locator('.document-tab').count();await page.locator('#open').click();await page.locator('[data-mode=file]').click();await page.locator('#import-dialog input[type=file]').setInputFiles({name:'voice.wav',mimeType:'audio/wav',buffer:Buffer.from('disabled')});await page.waitForFunction(()=>document.querySelector('#import-dialog [role=status]').textContent.includes('無効'));assert.equal(await page.locator('.document-tab').count(),count)
 await page.screenshot({path:path.join(root,'output/import-tree.png')});assert.deepEqual(errors,[])
 console.log('PASS: lazy emoji, folders/drop/reload, menus, HTML import/export, editing during import, disabled media')
}catch(error){if(page){console.error(await page.locator('#notice').textContent());await page.screenshot({path:path.join(root,'output/import-tree-failure.png')})}throw error}
finally{if(browser)await browser.close();child.stdin.end('\n');await once(child,'exit')}
