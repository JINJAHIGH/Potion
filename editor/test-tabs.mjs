import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {readFile,readdir} from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
const root=path.resolve('..'),child=spawn(process.env.POTION_PYTHON || 'python',[path.join(root,'scripts/test_server.py')],{stdio:['pipe','pipe','inherit']})
let browser,page
try{
  const [data]=await once(child.stdout,'data'),session=JSON.parse(data.toString())
  browser=await chromium.launch({channel:'msedge',headless:true})
  const context=await browser.newContext({viewport:{width:1280,height:900}})
  page=await context.newPage();page.setDefaultTimeout(15000)
  const errors=[];page.on('pageerror',e=>errors.push(e.message))
  await page.goto(session.url)
  // タブを離れたときの保存と、Undo/Redo後の保存が直列に完了するまで待つ。
  const saved=()=>page.waitForFunction(()=>document.getElementById('status').textContent==='保存済み',null,{timeout:35000})
  await page.waitForFunction(()=>document.getElementById('status').textContent==='未入力')
  await page.locator('.page-title').click();await page.keyboard.insertText('タブA');await page.keyboard.press('Enter');await page.keyboard.insertText('最初の本文')
  await saved()
  const first=await page.locator('.document-tab').getAttribute('data-id')
  await page.locator('#add-icon').click();await page.locator('.emoji-grid button').first().waitFor()
  assert.ok(await page.locator('.emoji-grid button').count()<=120)
  await page.locator('#emoji-picker input').fill('にっこり笑う')
  await page.locator('.emoji-grid button').first().click()
  await saved()
  await page.locator('#emoji').click();assert.match(await page.locator('#emoji-group-recent').innerText(),/😀/);await page.keyboard.press('Escape')
  await page.locator('#new-tab').click();await page.waitForFunction(()=>document.querySelectorAll('.document-tab').length===2)
  await page.locator('.page-title').click();await page.keyboard.insertText('タブB');await page.keyboard.press('Enter');await page.keyboard.insertText('Bだけの本文');await saved()
  const second=await page.locator('.tab-select[aria-selected=true]').getAttribute('id')
  await page.locator('#tab-'+first).click()
  assert.match(await page.locator('.tiptap').innerText(),/最初の本文/)
  await page.locator('.tiptap p').last().click();await page.keyboard.press('End');await page.keyboard.insertText('履歴確認')
  await page.locator('#'+second).click();await page.locator('#tab-'+first).click()
  await page.locator('.tiptap p').last().click();await page.keyboard.press('Control+z')
  assert.doesNotMatch(await page.locator('.tiptap').innerText(),/履歴確認/)
  await page.keyboard.press('Control+y');assert.match(await page.locator('.tiptap').innerText(),/履歴確認/);await saved()
  console.log('tabs preserve text and undo history; local emoji list/history works')

  // サーバー保存後の応答だけを遅らせ、保存中の入力と別タブの状態を検証する。
  let release,received;const arrived=new Promise(resolve=>received=resolve),gate=new Promise(resolve=>release=resolve)
  let delayed=false
  await context.route('**/api/save',async route=>{
    if(!delayed){delayed=true;const response=await route.fetch();received();await gate;await route.fulfill({response})}else await route.continue()
  })
  await page.locator('.tiptap p').last().click();await page.keyboard.press('End');await page.keyboard.insertText('保存前')
  await arrived
  assert.equal(await page.evaluate(()=>noteEditor.isEditable),true)
  await page.keyboard.insertText('保存中の追記')
  await page.locator('#'+second).click();await page.locator('.tiptap p').last().click();await page.keyboard.press('End');await page.keyboard.insertText('B追記')
  release();await saved()
  assert.match(await page.locator('.tiptap').innerText(),/B追記/)
  assert.doesNotMatch(await page.locator('.tiptap').innerText(),/保存中の追記/)
  await page.locator('#tab-'+first).click();await saved();assert.match(await page.locator('.tiptap').innerText(),/保存中の追記/)
  const persisted=JSON.parse(await readFile(path.join(session.root,'pages',first+'.potion.json'),'utf8'))
  assert.match(JSON.stringify(persisted.document),/保存中の追記/)
  await context.unroute('**/api/save')
  console.log('late save response preserves continued editing and other tab')

  // 連続入力でも10秒を目安に保存される。入力が止まった後の保存ではない。
  const saving=[];context.on('request',request=>{if(request.url().endsWith('/api/save'))saving.push(Date.now())})
  await page.locator('.tiptap p').last().click();await page.keyboard.press('End')
  const start=Date.now()
  for(let i=0;i<28;i++){await page.keyboard.insertText('連');await page.waitForTimeout(400)}
  assert.ok(saving.some(t=>t-start>=9000&&t-start<11200),'continuous editing must initiate a save around 10 seconds')
  await saved()
  await page.locator('#sidebar-pin').click();await page.mouse.move(900,80)
  await page.waitForFunction(()=>document.getElementById('workspace').classList.contains('sidebar-collapsed'))
  await page.mouse.move(30,160);assert.equal(await page.locator('#workspace').evaluate(el=>el.classList.contains('sidebar-collapsed')),true)
  await page.mouse.move(900,80);await page.waitForTimeout(1200)
  assert.equal(await page.locator('#workspace').evaluate(el=>el.classList.contains('sidebar-collapsed')),true)
  const pinned=page.waitForResponse(r=>r.url().endsWith('/api/preferences')&&r.ok()&&r.request().postDataJSON().patch?.sidebarPinned===true)
  await page.locator('#sidebar-toggle').dblclick()
  assert.equal(await page.locator('#workspace').evaluate(el=>el.classList.contains('sidebar-pinned')),true)
  await pinned
  await page.reload();await saved()
  await page.locator('.document-tab').nth(1).waitFor()
  assert.equal(await page.locator('.document-tab').count(),2)
  await page.locator('#emoji').click();assert.match(await page.locator('#emoji-group-recent').innerText(),/😀/);await page.keyboard.press('Escape')

  // 実際のマウスドラッグで、プレビュー位置とドロップ後の順序を確認する。
  await page.evaluate(()=>noteEditor.commands.insertContentAt(noteEditor.state.doc.content.size,[{type:'paragraph',content:[{type:'text',text:'移動ブロック'}]},{type:'paragraph',content:[{type:'text',text:'移動先'}]}]))
  const source=page.locator('.tiptap p').filter({hasText:'移動ブロック'}),target=page.locator('.tiptap p').filter({hasText:'移動先'})
  await source.hover();const grip=await page.locator('#drag-block').boundingBox(),dest=await target.boundingBox()
  await page.mouse.move(grip.x+10,grip.y+12);await page.mouse.down();await page.mouse.move(grip.x+40,grip.y+20,{steps:5})
  await page.mouse.move(dest.x+80,dest.y+dest.height-2,{steps:10});await page.waitForTimeout(100)
  assert.equal(await page.locator('.drag-preview').isVisible(),true)
  const preview=await page.locator('.drag-preview').boundingBox();assert.ok(preview.x>dest.x+80)
  await page.mouse.up();await page.waitForTimeout(200)
  assert.equal(await page.locator('.drag-preview').count(),0)
  assert.match(await page.locator('.tiptap').innerText(),/移動先\s+移動ブロック/)
  await saved();await page.screenshot({path:path.join(root,'output/tabs-editor.png')})
  assert.deepEqual(errors,[])
  console.log('PASS: continuous autosave, tab restoration, sidebar, emoji history, moving drag preview/drop')
}catch(error){if(page){console.error(await page.locator('#notice').textContent());await page.screenshot({path:path.join(root,'output/tabs-failure.png')})}throw error}
finally{if(browser)await browser.close();child.stdin.end('\n');await once(child,'exit')}
