// 隔離した試験用Edgeによる自動試験。既定プロファイルでの実操作とは区別する。
import { chromium } from 'playwright'
import {checkSidebar} from './test-sidebar31.mjs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
const root = path.resolve('..')
await mkdir(path.join(root,'output'),{recursive:true})
const child = spawn(process.env.POTION_PYTHON || 'python', [path.join(root,'scripts/test_server.py')], {stdio:['pipe','pipe','inherit']})
let browser, page
try {
  const [data] = await once(child.stdout,'data')
  const session = JSON.parse(data.toString())
  browser = await chromium.launch({channel:'msedge',headless:true})
  page = await browser.newPage({viewport:{width:1280,height:900}})
  page.setDefaultTimeout(35000)
  const errors = [], external = []
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',route=>{if(!route.request().url().startsWith('http://127.0.0.1:') && !route.request().url().startsWith('data:')) {external.push(route.request().url());route.abort()} else route.continue()})
  await page.goto(session.url)
  const waitSaved = () => page.waitForFunction(()=>document.getElementById('status').textContent==='保存済み')
  await page.waitForFunction(()=>document.getElementById('status').textContent==='未入力')
  console.log('initial page ready')
  await page.locator('.page-title').click()
  await page.keyboard.insertText('検証ノート')
  await page.keyboard.press('Enter')
  await page.keyboard.insertText('日本語の本文')
  await waitSaved()
  await page.keyboard.press('End')
  await page.keyboard.insertText('追記')
  await page.keyboard.press('Control+z')
  assert.equal((await page.locator('.tiptap').innerText()).trim(),'検証ノート\n\n日本語の本文')
  await page.keyboard.press('Control+y')
  assert.match(await page.locator('.tiptap').innerText(),/追記/)
  await waitSaved()
  console.log('text and undo/redo saved')
  await page.keyboard.press('Enter')
  await page.keyboard.insertText('/todo')
  await page.locator('#menu .menu-item').filter({hasText:'ToDo'}).click()
  await page.keyboard.insertText('確認する')
  await page.locator('.tiptap input[type=checkbox]').check()
  await waitSaved()
  console.log('task saved')
  // 各拡張の保存・復元はEditorコマンドでまとめて検証する。
  await page.evaluate(()=>{
    const p=text=>({type:'paragraph',content:[{type:'text',text}]})
    const e=window.noteEditor
    e.commands.insertContentAt(e.state.doc.content.size,[
      {type:'codeBlock',attrs:{language:'python',lines:true,wrap:true},content:[{type:'text',text:'print("Potion")'}]},
      {type:'details',attrs:{open:true},content:[{type:'detailsSummary',content:[{type:'text',text:'補足'}]},{type:'detailsContent',content:[p('折りたたみの本文')]}]},
      {type:'table',content:[{type:'tableRow',content:[{type:'tableHeader',content:[p('項目')]},{type:'tableHeader',content:[p('値')]}]},{type:'tableRow',content:[{type:'tableCell',content:[p('名前')]},{type:'tableCell',content:[p('Potion')]}]}]},
      p('末尾')])
  })
  await page.locator('#image-file').setInputFiles(path.join(root,'assets/potion-purple-48.png'))
  await page.waitForSelector('.image-block img')
  await page.evaluate(()=>{const e=window.noteEditor;e.state.doc.descendants((n,pos)=>{if(n.type.name==='image') e.view.dispatch(e.state.tr.setNodeMarkup(pos,undefined,{...n.attrs,width:160}))})})
  await waitSaved()
  console.log('rich blocks saved')
  // 本文とハンドルの間をゆっくり横切っても消えない。
  const tail=page.locator('.tiptap p').filter({hasText:'末尾'})
  await tail.hover()
  const rect=await tail.boundingBox(), grip=await page.locator('#drag-block').boundingBox()
  await page.mouse.move(rect.x+10,rect.y+10)
  await page.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2,{steps:25})
  assert.equal(await page.locator('#drag-block').isVisible(),true)
  await page.waitForTimeout(250)
  assert.equal(await page.locator('#add-block').isVisible(),true)
  // 独自メニューが表示され、Escapeで編集へ戻れる。
  await tail.click({button:'right'})
  assert.equal(await page.locator('#menu[role=menu]').isVisible(),true)
  assert.match(await page.locator('#menu').innerText(),/ブロックの操作/)
  await page.keyboard.press('Escape')
  const beforeMove=await page.evaluate(()=>window.noteEditor.getJSON().content.findIndex(n=>n.content?.[0]?.text==='末尾'))
  await page.locator('.tiptap p').filter({hasText:'末尾'}).hover()
  await page.locator('#drag-block').click()
  await page.locator('#menu .menu-item').filter({hasText:'上へ移動'}).click()
  assert.equal(await page.evaluate(()=>window.noteEditor.getJSON().content.findIndex(n=>n.content?.[0]?.text==='末尾')),beforeMove-1)
  await waitSaved()
  const before=await page.evaluate(()=>JSON.parse(Note.snapshot()))
  await page.reload();await waitSaved()
  const after=await page.evaluate(()=>JSON.parse(Note.snapshot()))
  assert.deepEqual(after.document,before.document)
  assert.deepEqual(after.assets,before.assets)
  await page.evaluate(()=>Note.imagesReady())
  assert.equal(await page.locator('.image-block img').evaluate(img=>img.naturalWidth),48)
  // 破損したページを開いても現在の文書を破棄しない。
  assert.equal(await page.evaluate(()=>{
    const original=JSON.stringify(window.noteEditor.getJSON())
    try { Note.load({document:{type:'doc',content:[{type:'pageTitle'},{type:'tableRow'}]}}) } catch {}
    return JSON.stringify(window.noteEditor.getJSON())===original
  }),true)
  // IME変換中のキーイベントが独自ショートカットを発火しないことだけを模擬する。
  await page.evaluate(()=>{window.actionsDuringComposition=0;addEventListener('potion-action',()=>window.actionsDuringComposition++);document.dispatchEvent(new KeyboardEvent('keydown',{key:'n',ctrlKey:true,isComposing:true,bubbles:true}))})
  assert.equal(await page.evaluate(()=>window.actionsDuringComposition),0)
  // 外部変更は上書きせず、保護ファイルが残る。
  const filenames=await readdir(path.join(session.root,'pages'))
  const file=path.join(session.root,'pages',filenames.find(f=>f.endsWith('.potion.json')))
  const raw=JSON.parse(await readFile(file,'utf8')); raw.document.content[0].content=[{type:'text',text:'外部変更'}]
  await writeFile(file,JSON.stringify(raw))
  await page.evaluate(()=>window.noteEditor.commands.insertContentAt(window.noteEditor.state.doc.content.size,{type:'paragraph',content:[{type:'text',text:'競合しても保護'}]}))
  await page.waitForFunction(()=>document.getElementById('status').textContent==='保存できていません')
  assert.match(await page.locator('#notice').innerText(),/他の操作/)
  // 終了要求でも保存競合を無視しない。
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('potion-action',{detail:'exit'})))
  await page.waitForTimeout(3400)
  assert.equal(await page.evaluate(()=>window.noteEditor.isEditable),true)
  assert.equal(await page.evaluate(()=>fetch('/api/ping',{method:'POST',headers:{'Content-Type':'application/json','X-Potion-Token':sessionStorage.getItem('potion-token')},body:JSON.stringify({client:'exit-observer'})}).then(r=>r.json()).then(x=>x.exit)),null)
  await page.evaluate(()=>navigator.sendBeacon('/api/leave',new Blob([JSON.stringify({client:'exit-observer',token:sessionStorage.getItem('potion-token')})],{type:'application/json'})))
  assert.match(await readFile(file,'utf8'),/外部変更/)
  assert.ok((await readdir(path.join(session.root,'recovery'))).length)
  await page.locator('#protect').click()
  await page.waitForFunction(()=>document.getElementById('status').textContent==='別ページに保存済み')
  assert.equal((await readdir(path.join(session.root,'pages'))).filter(f=>f.endsWith('.potion.json')).length,2)
  // Markdownは新しいページへ。外部画像をネットワークへ要求しない。
  await page.locator('#open').click()
  await page.locator('#import-dialog input[type=file]').setInputFiles({name:'取込.md',mimeType:'text/markdown',buffer:Buffer.from('# 取込ページ\n\n**太字** と [リンク](https://example.invalid)\n\n- [x] 済み\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n![外部](https://example.invalid/picture.png)\n\n```js\nconst x = 1\n```')})
  await page.locator('.safe-import [value=safe]').click()
  await page.waitForFunction(()=>document.querySelector('.page-title')?.textContent==='取込ページ')
  assert.equal(await page.locator('.tiptap strong').textContent(),'太字')
  assert.equal(await page.locator('.tiptap table').count(),1)
  assert.equal(await page.locator('.tiptap input[type=checkbox]').isChecked(),true)
  assert.equal(external.length,0)
  // Markdown書出しはダウンロードでなくPython管理のexportsへ作成する。
  await waitSaved()
  await page.locator('.page-title').click()
  await page.keyboard.press('Control+Shift+s')
  await page.waitForFunction(()=>document.getElementById('notice-text').textContent.startsWith('書き出しました:'))
  const exports=await readdir(path.join(session.root,'exports'))
  assert.equal(exports.length,1)
  assert.match(await readFile(path.join(session.root,'exports',exports[0]),'utf8'),/\*\*太字\*\*/)
  await page.keyboard.press('Control+k')
  await page.locator('#search').fill('取込')
  assert.equal(await page.locator('#page-search-results [role=option]').count(),1)
  await page.keyboard.press('Escape')
  await checkSidebar(page)
  await page.screenshot({path:path.join(root,'output/full-editor.png'),fullPage:true})
  await page.locator('#settings').click()
  await page.locator('#settings-tab-1').click()
  await page.locator('.settings-hub [name=theme]').selectOption('dark')
  await page.keyboard.press('Escape')
  await page.locator('.settings-hub').waitFor({state:'detached'})
  await page.screenshot({path:path.join(root,'output/dark-editor.png'),fullPage:true})
  await page.setViewportSize({width:480,height:800})
  assert.equal(await page.locator('#status').isVisible(),true)
  assert.ok((await page.locator('#status').boundingBox()).y>=0)
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  await page.screenshot({path:path.join(root,'output/narrow-editor.png'),fullPage:true})
  assert.deepEqual(errors,[])
  await page.emulateMedia({reducedMotion:'reduce'})
  assert.equal(await page.locator('#save').evaluate(el=>getComputedStyle(el).transitionDuration),'0s')
  // 保存済みになるまで編集を凍結し、確認後に終了する。closeだけは試験用に置換。
  await page.evaluate(()=>{window.close=()=>{window.testClosed=true}; window.noteEditor.commands.insertContentAt(window.noteEditor.state.doc.content.size,{type:'paragraph',content:[{type:'text',text:'終了時の保存'}]});window.dispatchEvent(new CustomEvent('potion-action',{detail:'exit'}))})
  await page.waitForFunction(()=>window.testClosed===true)
  assert.equal(await page.locator('#status').textContent(),'終了しました')
  console.log('PASS: edit, autosave, undo/redo, slash, task, table, code, details, image, reload, conflict recovery, Markdown, search, narrow layout; no page errors or external requests')
} catch(error) {
  if(page) { console.error('UI state:',await page.locator('#notice').textContent(),await page.locator('#status').textContent()); await page.screenshot({path:path.join(root,'output/test-failure.png')}) }
  throw error
} finally {
  if(browser) await browser.close()
  child.stdin.end('\n')
  await once(child,'exit')
}
