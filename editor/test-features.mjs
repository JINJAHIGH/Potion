// 個人のノートを使わず、今回の機能を隔離したEdgeで確認する。
import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdir} from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
const root=path.resolve('..')
await mkdir(path.join(root,'output'),{recursive:true})
const child=spawn(process.env.POTION_PYTHON||'python',[path.join(root,'scripts/test_server.py')],{stdio:['pipe','pipe','inherit']})
let browser,page
try{
  const [data]=await once(child.stdout,'data'),session=JSON.parse(data.toString())
  browser=await chromium.launch({channel:'msedge',headless:true});page=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:'reduce'});page.setDefaultTimeout(30000)
  const errors=[],external=[];page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',route=>{if(!route.request().url().startsWith('http://127.0.0.1:')&&!route.request().url().startsWith('data:')){external.push(route.request().url());route.abort()}else route.continue()})
  await page.goto(session.url)
  const saved=()=>page.waitForFunction(()=>document.getElementById('status').textContent==='保存済み')
  const api=(name,data={})=>page.evaluate(async({name,data})=>{const response=await fetch('/api/'+name,{method:'POST',headers:{'Content-Type':'application/json','X-Potion-Token':sessionStorage.getItem('potion-token')},body:JSON.stringify({...data,client:'feature-test'})});if(!response.ok)throw Error('API '+name+' '+response.status);return response.json()},{name,data})
  await page.waitForFunction(()=>document.getElementById('status').textContent==='未入力');console.log('PASS startup')
  await page.locator('.page-title').click();await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>noteEditor.state.selection.$from.parent.type.name),'paragraph')
  await page.evaluate(()=>noteEditor.commands.setContent({type:'doc',content:[{type:'pageTitle',content:[{type:'text',text:'新機能試験'}]},{type:'tableOfContents'},{type:'heading',attrs:{level:1},content:[{type:'text',text:'はじめに'}]},{type:'paragraph',content:[{type:'text',text:'本文 '.repeat(80)}]},{type:'heading',attrs:{level:2},content:[{type:'text',text:'詳細'}]},{type:'codeBlock',attrs:{language:'mermaid'},content:[{type:'text',text:'flowchart TD\n  A["開始"]\n  B{"判断"}\n  A --> B'}]},{type:'paragraph'}]}))
  await saved();await page.locator('.mermaid-preview svg').waitFor();assert.equal(await page.locator('.toc-block a').count(),2)
  await page.locator('#outline-bar').hover();assert.equal(await page.locator('#outline-bar a').count(),2);await page.locator('#outline-bar a').last().click();assert.equal(await page.evaluate(()=>noteEditor.state.selection.$from.parent.textContent),'詳細')
  await page.locator('.tiptap > p').first().hover();await page.locator('#drag-block').waitFor();const positions=await page.evaluate(()=>{const p=document.querySelector('.tiptap > p').getBoundingClientRect(),h=document.getElementById('drag-block').getBoundingClientRect();return [p.top+p.height/2,h.top+h.height/2]});assert.ok(Math.abs(positions[0]-positions[1])<3,JSON.stringify(positions))
  await page.getByRole('button',{name:'コードモード',exact:true}).click();assert.ok(await page.locator('.code-content .hljs-keyword').count());await page.getByRole('button',{name:'プレビューモード',exact:true}).click()
  await page.getByRole('button',{name:'ビジュアル編集',exact:true}).click();await page.locator('.diagram-dialog').waitFor();await page.waitForFunction(()=>!document.querySelector('.diagram-header .settings-primary').disabled);assert.equal(await page.locator('.diagram-canvas .diagram-node').count(),2)
  await page.locator('.diagram-palette button').filter({hasText:'データベース'}).click();assert.equal(await page.locator('.diagram-canvas .diagram-node').count(),3)
  await page.getByRole('textbox',{name:'ラベル',exact:true}).fill('保存先');await page.getByRole('textbox',{name:'ラベル',exact:true}).press('Tab')
  await page.getByRole('button',{name:'線でつなぐ',exact:true}).click();await page.locator('.diagram-node[data-id="B"]').click();await page.locator('.diagram-node[data-id="P1"]').click()
  await page.locator('.diagram-header').getByRole('button',{name:'自動配置',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('.diagram-header .settings-primary').disabled)
  assert.match(await page.locator('.diagram-status').textContent(),/再配置しました/)
  assert.equal(await page.getByRole('combobox',{name:'図の方向',exact:true}).inputValue(),'TD')
  assert.equal(await page.getByRole('button',{name:'線でつなぐ',exact:true}).getAttribute('aria-pressed'),'false')
  await page.locator('.diagram-node[data-id="B"]').click()
  await page.getByRole('combobox',{name:'形',exact:true}).selectOption('circle')
  assert.equal(await page.locator('.diagram-node[data-id="B"]').getAttribute('data-shape'),'circle')
  const moving=page.locator('.diagram-node[data-id="B"]'),beforeMove=await moving.boundingBox()
  await page.mouse.move(beforeMove.x+beforeMove.width/2,beforeMove.y+beforeMove.height/2);await page.mouse.down();await page.mouse.move(beforeMove.x+beforeMove.width/2+60,beforeMove.y+beforeMove.height/2+45,{steps:8});await page.mouse.up()
  const afterMove=await moving.boundingBox();assert.ok(afterMove.x>beforeMove.x+40)
  assert.equal(await page.locator('.diagram-dialog').isVisible(),true)
  await page.getByRole('textbox',{name:'ラベル',exact:true}).fill('判断の変更')
  await page.screenshot({path:path.join(root,'output/diagram-editor.png')})
  await page.locator('.diagram-header').getByRole('button',{name:'閉じる',exact:true}).click();await page.locator('.diagram-dialog').waitFor({state:'detached'});await saved()
  assert.match(await page.evaluate(()=>noteEditor.getJSON().content.find(n=>n.type==='codeBlock').content[0].text),/保存先/)
  await page.reload();await saved();await page.locator('.mermaid-preview svg').waitFor();assert.equal(await page.locator('.toc-block a').count(),2);console.log('PASS TOC, center handles, Mermaid GUI layout/save/reload')
  await page.evaluate(()=>{const pos=noteEditor.state.doc.firstChild.nodeSize+2;noteEditor.commands.setTextSelection({from:pos+1,to:pos+3})})
  await page.locator('[data-format="bold"]').hover();await page.locator('#format-tooltip').waitFor();assert.equal(await page.locator('#format-tooltip').textContent(),'太字');assert.equal(await page.locator('[data-format="color"] svg').count(),1)
  await page.locator('#settings').click();await page.getByRole('spinbutton',{name:'最近開いたページの件数'}).fill('3');await page.locator('.settings-footer').getByRole('button',{name:'保存',exact:true}).click();await page.locator('.settings-dialog').waitFor({state:'detached'})
  const original=await page.locator('.document-tab').first().getAttribute('data-id')
  // 保存応答を遅らせても複製直後から追記できる。
  let release;const gate=new Promise(resolve=>release=resolve)
  await page.route('**/api/save',async route=>{await gate;await route.continue()})
  await page.evaluate(()=>dispatchEvent(new CustomEvent('potion-action',{detail:'duplicate'})))
  await page.waitForFunction(()=>document.querySelectorAll('.document-tab').length===2,{},{timeout:2000})
  await page.evaluate(()=>noteEditor.chain().focus('end').insertContent('複製中の追記').run());assert.notEqual(await page.locator('#status').textContent(),'保存済み');release();await page.unroute('**/api/save');await saved()
  const copy=await page.locator('.tab-select[aria-selected="true"]').getAttribute('id');await page.reload();await saved();assert.match(await page.locator('#editor').textContent(),/複製中の追記/);console.log('PASS optimistic duplicate')
  // サイドバーのフォルダ階層と、削除確認を実際のメニューから操作。
  let tree=await api('tree');const folder=await api('tree',{revision:tree.revision,action:{operation:'folder',name:'検証フォルダ',parent:null}})
  tree=await api('tree',{revision:folder.revision,action:{operation:'move',id:original,parent:folder.id,index:0}})
  await page.reload();await saved();await page.locator(`#pages .page-row[data-id="${original}"]`).click();await page.waitForFunction(()=>document.getElementById('crumb').textContent.startsWith('検証フォルダ/'))
  page.on('dialog',d=>d.accept());await page.locator(`#pages .tree-row[data-id="${folder.id}"]`).click({button:'right'});await page.locator('#sidebar-menu').getByRole('button',{name:'フォルダを削除',exact:true}).click()
  await page.waitForFunction(id=>!document.querySelector(`#pages .tree-row[data-id="${id}"]`),folder.id);await page.waitForFunction(async id=>{const r=await fetch('/api/list',{method:'POST',headers:{'Content-Type':'application/json','X-Potion-Token':sessionStorage.getItem('potion-token')},body:JSON.stringify({client:'feature-test'})});return !(await r.json()).pages.some(p=>p.id===id)},original)
  assert.ok(await page.locator('#recent-pages button').count()<=3)
  await page.screenshot({path:path.join(root,'output/features-editor.png')})
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);console.log('PASS folder breadcrumb/delete, recent settings, tooltips, no external requests')
}catch(error){if(page){console.error('NOTICE:',await page.locator('#notice').textContent());console.error('DIAGRAM:',await page.locator('.diagram-status').allTextContents());await page.screenshot({path:path.join(root,'output/features-failure.png')})}throw error}
finally{if(browser)await browser.close();child.stdin.end('\n');await once(child,'exit')}
