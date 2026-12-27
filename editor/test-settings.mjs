import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import path from 'node:path'
import assert from 'node:assert/strict'
const root=path.resolve('..'),child=spawn(process.env.POTION_PYTHON || 'python',[path.join(root,'scripts/test_server.py')],{stdio:['pipe','pipe','inherit']})
let browser,page
try{
 const [data]=await once(child.stdout,'data'),session=JSON.parse(data)
 browser=await chromium.launch({channel:'msedge',headless:true});page=await browser.newPage({viewport:{width:1200,height:900}});page.setDefaultTimeout(15000);await page.goto(session.url);await page.waitForFunction(()=>document.querySelector('#status').textContent==='未入力')
 const open=async()=>{await page.locator('#settings').click();await page.getByRole('dialog').waitFor()}
 // onclose で外観のプレビューを元に戻してから、ダイアログの要素が取り除かれる。
 const closed=()=>page.locator('.settings-dialog').waitFor({state:'detached'})
 await open();await page.getByRole('tab',{name:'外観',exact:true}).click();await page.getByLabel('テーマ',{exact:true}).selectOption('dark');assert.ok(await page.locator('body').evaluate(e=>e.classList.contains('dark')))
 await page.getByRole('button',{name:'キャンセル',exact:true}).click();await closed();assert.ok(!await page.locator('body').evaluate(e=>e.classList.contains('dark')))
 await open();await page.getByRole('tab',{name:'外観',exact:true}).click();await page.getByLabel('テーマ',{exact:true}).selectOption('dark');await page.getByLabel('本文の文字サイズ（px）').fill('20');await page.getByRole('dialog').getByRole('button',{name:'保存',exact:true}).click();await page.getByRole('dialog').waitFor({state:'detached'});await page.reload();await page.waitForFunction(()=>document.querySelector('#status').textContent==='未入力');assert.ok(await page.locator('body').evaluate(e=>e.classList.contains('dark')));assert.equal(await page.locator('.tiptap').evaluate(e=>getComputedStyle(e).fontSize),'20px')
 await open();await page.getByRole('tab',{name:'外観',exact:true}).click();await page.getByRole('button',{name:'既定値',exact:true}).click();assert.equal(await page.getByLabel('本文の文字サイズ（px）').inputValue(),'16');await page.keyboard.press('Escape');await closed();assert.ok(!await page.locator('body').evaluate(e=>e.classList.contains('dark')))
 await open();await page.getByRole('tab',{name:'Potion について',exact:true}).click();await page.getByRole('button',{name:'アップデートを確認'}).click();await page.getByText('更新先は設定されていません。',{exact:true}).waitFor()
 await page.getByRole('tab',{name:'基本',exact:true}).click();await page.getByRole('dialog').locator('input[type=file]').setInputFiles({name:'settings.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({potionSettings:1,values:{theme:'light',saveInterval:12000}}))});await page.getByText('設定を読み込みました。「キャンセル」で元に戻せます。',{exact:true}).waitFor();await page.getByRole('button',{name:'設定を書き出す'}).click();await page.getByText('設定を書き出しました。ページやパス、履歴は含みません。',{exact:true}).waitFor()
 await page.locator('.settings-hint').filter({hasText:'保存済み'}).waitFor()
 await page.route('**/api/preferences',route=>route.fulfill({status:500,json:{error:'試験用の保存失敗'}}),{times:1})
 await page.getByRole('tab',{name:'外観',exact:true}).click()
 await page.getByLabel('テーマ',{exact:true}).selectOption('dark')
 await page.getByText('保存できませんでした。試験用の保存失敗',{exact:true}).waitFor()
 await page.getByRole('button',{name:'キャンセル',exact:true}).click()
 await closed()
 assert.ok(!await page.locator('body').evaluate(e=>e.classList.contains('dark')))
 await page.screenshot({path:path.join(root,'output/settings-tested.png')});console.log('PASS: settings preview/cancel/save/reload/defaults/import/export/failure/update information')
}finally{if(browser)await browser.close();child.stdin.end('\n');await once(child,'exit')}
