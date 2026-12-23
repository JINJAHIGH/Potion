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
 const errors=[];page.on('pageerror',e=>errors.push(e.message))
 await page.goto(session.url);await page.waitForFunction(()=>document.querySelector('#status').textContent==='未入力')
 for(const [wrap,font] of [[false,14],[true,14],[true,24]]){
  await page.evaluate(font=>document.body.style.setProperty('--code-size',font+'px'),font)
  await page.evaluate(wrap=>noteEditor.commands.setContent({type:'doc',content:[{type:'pageTitle',content:[{type:'text',text:'行番号試験'}]},{type:'codeBlock',attrs:{language:'text',lines:true,wrap},content:[{type:'text',text:Array.from({length:200},(_,i)=>i%5===0?'長い行とタブ\t'.repeat(35):'line '+i).join('\n')}]}]}),wrap)
  await page.waitForTimeout(500)
  const sizes=await page.evaluate(()=>{const pre=document.querySelector('.code-content pre'),nums=document.querySelector('.line-numbers'),last=nums.lastElementChild;return {pre:pre.getBoundingClientRect().height,numbers:nums.getBoundingClientRect().height,lastBottom:last.getBoundingClientRect().bottom-pre.getBoundingClientRect().top,count:nums.children.length}})
  console.log('lines',wrap,font,sizes)
  assert.equal(sizes.count,200);assert.ok(Math.abs(sizes.lastBottom-sizes.pre)<25,'全行の番号の高さが本文と一致する')
 }
 await page.evaluate(()=>noteEditor.commands.setContent({type:'doc',content:[{type:'pageTitle'},{type:'codeBlock',attrs:{language:'mermaid'},content:[{type:'text',text:'flowchart TD\n A[開始] --> B[終了]'}]}]}))
 await page.locator('.mermaid-preview svg').waitFor();console.log('code preview ready');const codeBefore=await page.locator('.mermaid-preview svg').boundingBox()
 await page.locator('.code-block').hover();await page.locator('.preview-zoom [title="拡大"]').click();assert.ok((await page.locator('.mermaid-preview svg').boundingBox()).width>codeBefore.width*1.2)
 console.log('code zoom passed');await page.locator('.mermaid-edit').click();await page.getByRole('tab',{name:'プレビュー',exact:true}).click();await page.locator('.diagram-layout-preview svg').waitFor();console.log('dialog preview ready')
 const before=await page.locator('.diagram-layout-preview svg').boundingBox()
 await page.locator('.diagram-canvas-tools').getByRole('button',{name:'拡大',exact:true}).click()
 const after=await page.locator('.diagram-layout-preview svg').boundingBox()
 assert.ok(after.width>before.width*1.05,'プレビューの実寸が拡大する')
 await page.getByRole('tab',{name:'編集',exact:true}).click()
 const nodeBefore=await page.locator('.diagram-node[data-id=A]').boundingBox();await page.locator('.diagram-canvas-tools').getByRole('button',{name:'縮小',exact:true}).click();assert.ok((await page.locator('.diagram-node[data-id=A]').boundingBox()).width<nodeBefore.width*.95)
 await page.waitForFunction(()=>[...document.querySelectorAll('.diagram-shape-preview')].length===42&&[...document.querySelectorAll('.diagram-shape-preview')].every(n=>n.complete&&n.naturalWidth>0))
 await page.locator('.diagram-dialog').screenshot({path:'../build/diagram21.png'})
 const examples=await page.evaluate(async()=>{const {diagramCatalog,partExample}=await import('/diagram-catalog.js'),{renderDiagram}=await import('/diagrams.js');const results=[];for(const kind of diagramCatalog)for(const [label,code] of kind[3]){try{await renderDiagram(partExample(kind,code));results.push([kind[0],label,true])}catch(error){results.push([kind[0],label,error.message])}}return results})
 console.log('part examples',examples.length,examples.filter(r=>r[2]!==true));assert.ok(examples.every(r=>r[2]===true))
 page.once('dialog',d=>d.accept());await page.getByLabel('図の種類',{exact:true}).selectOption('sequenceDiagram')
 await page.waitForFunction(()=>[...document.querySelectorAll('.diagram-part-preview')].some(n=>n.complete&&n.naturalWidth>0))
 await page.getByRole('button',{name:'閉じる',exact:true}).click()
 assert.deepEqual(errors,[]);console.log('PASS revision21')
}finally{await browser?.close();child.stdin.end('\n');await once(child,'exit')}
