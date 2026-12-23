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
 const page=await browser.newPage({viewport:{width:1400,height:1000}});page.setDefaultTimeout(20000)
 const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR',e.message)})
 await page.goto(session.url);await page.waitForTimeout(3000);console.log('START',await page.locator('#status').innerText(),await page.locator('#notice-text').innerText());await page.waitForFunction(()=>document.querySelector('#status').textContent==='未入力')
 let saves=0;page.on('request',r=>{if(r.url().endsWith('/api/save'))saves++})
 await page.locator('#new-tab').click();await page.waitForTimeout(2000);assert.equal(saves,0)
 await page.locator('.page-title').click();await page.keyboard.insertText('保持するタイトル')
 await page.waitForFunction(()=>document.querySelector('#status').textContent==='保存済み')
 const id=await page.locator('.tab-select[aria-selected=true]').getAttribute('id')
 await page.locator('#new-tab').click();await page.locator('#'+id).click()
 await page.locator('.document-tab:has(.tab-select[aria-selected=true])').hover();await page.locator('.document-tab:has(.tab-select[aria-selected=true]) .tab-close').click()
 await page.waitForTimeout(1000);assert.ok((await page.locator('#pages').innerText()).includes('保持するタイトル'))
 await page.locator('#auto-save').uncheck();await page.locator('.page-title').click();await page.keyboard.insertText('手動保存');const before=saves;await page.waitForTimeout(2000);assert.equal(saves,before)
 await page.locator('#save').click();await page.waitForTimeout(2000);console.log('MANUAL',await page.locator('#status').innerText(),await page.locator('#notice-text').innerText());await page.waitForFunction(()=>document.querySelector('#status').textContent==='保存済み')
 await page.evaluate(()=>noteEditor.commands.setContent({type:'doc',content:[{type:'pageTitle',content:[{type:'text',text:'コード試験'}]},{type:'paragraph',content:[{type:'text',text:'前文'}]},{type:'tableOfContents'},{type:'heading',attrs:{level:1},content:[{type:'text',text:'見出し'}]},{type:'codeBlock',attrs:{language:'javascript',lines:true},content:[{type:'text',text:'const x = 1;\nconst y = 2;'}]}]}))
 assert.equal(await page.evaluate(()=>noteEditor.getJSON().content[1].type),'tableOfContents')
 await page.locator('.code-content code').click();await page.keyboard.press('Control+a');assert.equal(await page.evaluate(()=>noteEditor.state.doc.textBetween(noteEditor.state.selection.from,noteEditor.state.selection.to,'\n')),'const x = 1;\nconst y = 2;')
 const boxes=await page.locator('.line-numbers>div').evaluateAll(nodes=>nodes.map(n=>({x:n.getBoundingClientRect().x,y:n.getBoundingClientRect().y})));assert.equal(boxes[0].x,boxes[1].x);assert.ok(boxes[1].y>boxes[0].y)
 await page.locator('.code-bar select').selectOption('markdown');assert.equal(await page.locator('.code-content').isVisible(),false)
 const results=await page.evaluate(async()=>{const {diagramCatalog}=await import('/diagram-catalog.js');const {renderDiagram}=await import('/diagrams.js');const results=[];for(const [kind,,code] of diagramCatalog){try{await renderDiagram(code);results.push([kind,true])}catch(e){results.push([kind,e.message])}}return results})
 const shapeResult=await page.evaluate(async()=>{const {shapes,diagramCode,renderDiagram}=await import('/diagrams.js');await renderDiagram(diagramCode({flow:true,direction:'LR',nodes:Object.keys(shapes).map((shape,i)=>({id:'S'+i,shape,label:shape})),edges:[],custom:''}));return Object.keys(shapes).length});console.log('shapes',shapeResult)
 console.log('diagram templates',JSON.stringify(results));assert.ok(results.every(r=>r[1]===true))
 await page.evaluate(()=>noteEditor.commands.setContent({type:'doc',content:[{type:'pageTitle'},{type:'codeBlock',attrs:{language:'mermaid'},content:[{type:'text',text:'flowchart TD\n A[開始] --> B[終了]'}]}]}))
 await page.locator('.mermaid-edit').click();await page.locator('.diagram-node[data-id=A]').waitFor();assert.equal(await page.locator('.diagram-viewport').isVisible(),true)
 await page.locator('.diagram-shape-button').first().click();await page.getByRole('button',{name:'閉じる',exact:true}).click();assert.ok((await page.evaluate(()=>noteEditor.getJSON().content[1].content[0].text)).includes('P1'))
 await page.locator('.mermaid-edit').click();await page.locator('.diagram-node[data-id=A]').click()
 await page.getByLabel('ラベル',{exact:true}).fill('変更後');await page.keyboard.press('Tab');await page.keyboard.press('Control+z');await page.keyboard.press('Control+Shift+z')
 await page.getByRole('tab',{name:'プレビュー',exact:true}).click();await page.locator('.diagram-layout-preview svg').waitFor();await page.getByRole('tab',{name:'編集',exact:true}).click()
 await page.locator('.diagram-dialog').screenshot({path:'../build/diagram19.png'})
 await page.getByRole('button',{name:'閉じる',exact:true}).click()
 assert.deepEqual(errors,[]);console.log('PASS revision19')
}finally{await browser?.close();child.stdin.end('\n');await once(child,'exit')}
