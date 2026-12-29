// 隔離したEdgeと一時保管庫で表の結合、書式、集計、コピーを確認する。
import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'

const server=spawn('python',['../scripts/test_server.py'],{stdio:['pipe','pipe','inherit'],windowsHide:true})
const exited=once(server,'exit')
let browser
try{
  const {url}=JSON.parse((await once(server.stdout,'data'))[0])
  browser=await chromium.launch({channel:'msedge',headless:true})
  const page=await browser.newPage({reducedMotion:'reduce',viewport:{width:1250,height:790}})
  page.setDefaultTimeout(5000)
  const errors=[]
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
  await page.goto(url)
  await page.locator('.tab-select[aria-selected=true]').waitFor()
  const loc=s=>page.locator(s)
  const tool=label=>loc('#table-tools').getByRole('button',{name:label,exact:true})
  const row=r=>loc('.tiptap table tbody tr').nth(r)
  const cell=(r,c)=>row(r).locator(':scope>td,:scope>th').nth(c)
  const summary=col=>loc('.tiptap table tfoot tr>td span').nth(col)
  const table=()=>page.evaluate(()=>noteEditor.getJSON().content.find(n=>n.type==='table'))
  const data=[['項目','金額','補足'],['試料A','1,000','内訳A'],['試料B','２０','内訳B'],['試料C','','内訳C']]
  const reset=()=>page.evaluate(rows=>{
    const content=rows.map((r,y)=>({type:'tableRow',content:r.map(text=>({
      type:y?'tableCell':'tableHeader',content:[{type:'paragraph',content:text?[{type:'text',text}]:[]}]
    }))}))
    noteEditor.commands.setContent({type:'doc',content:[{type:'pageTitle',content:[{type:'text',text:'表の試験'}]},{type:'table',content},{type:'paragraph'}]})
  },data)
  const drag=async(from,to)=>{
    const a=await from.boundingBox(),b=await to.boundingBox()
    await page.mouse.move(a.x+18,a.y+12)
    await page.mouse.down()
    await page.mouse.move(b.x+b.width-14,b.y+b.height-10,{steps:10})
    await page.mouse.up()
  }
  const edge=async(r,c,direction,delta)=>{
    const q=await cell(r,c).boundingBox()
    const x=q.x+(direction==='column'?q.width-3:q.width/2)
    const y=q.y+(direction==='row'?q.height-3:q.height/2)
    await page.mouse.move(x,y)
    if(!delta)return page.mouse.dblclick(x,y)
    await page.mouse.down()
    await page.mouse.move(x+(direction==='column'?delta:0),y+(direction==='row'?delta:0),{steps:8})
    await page.mouse.up()
  }
  const copy=()=>page.evaluate(()=>{
    const clipboardData=new DataTransfer()
    noteEditor.view.dom.dispatchEvent(new ClipboardEvent('copy',{clipboardData,bubbles:true,cancelable:true}))
    return {text:clipboardData.getData('text/plain'),html:clipboardData.getData('text/html')}
  })
  const parsed=await page.evaluate(()=>{
    const html='<table data-calculations=\'["sum"]\'><tr style="height:82px"><td colwidth="120" style="font-weight:bold;text-align:right;text-decoration:underline line-through;color:#112233;background-color:#ffaabb">123</td></tr></table>'
    return window.Note.fromMarkdown('# Input\n\n'+html, '').content[1]
  })
  assert.deepEqual(parsed.attrs.calculations,['sum'])
  assert.equal(parsed.content[0].attrs.height,82)
  const imported=parsed.content[0].content[0]
  assert.deepEqual(imported.attrs.colwidth,[120])
  assert.equal(imported.attrs.underline,true)
  assert.equal(imported.attrs.bold,true)
  assert.equal(imported.attrs.strike,true)
  assert.equal(imported.attrs.color,'#112233')
  assert.equal(imported.attrs.backgroundColor,'#ffaabb')
  assert.equal(imported.content[0].content[0].marks,undefined)
  await reset()
  assert.equal(await cell(3,1).locator('p').evaluate(p=>getComputedStyle(p,'::before').content),'none')
  const bottom=loc('.tiptap .tableWrapper + p')
  const topBefore=(await bottom.boundingBox()).y
  await cell(1,1).hover()
  const pending=loc('.table-calc-empty')
  assert.equal(await pending.locator('select').count(),3)
  assert.equal(await pending.innerText(),'')
  assert.equal(await pending.evaluate(div=>getComputedStyle(div).opacity),'1')
  assert.equal((await bottom.boundingBox()).y,topBefore)
  await pending.locator('select').nth(1).selectOption('sum')
  assert.equal(await summary(1).innerText(),'合計 1,020')
  await cell(1,1).click()
  await cell(3,1).click()
  await page.keyboard.insertText('1,2')
  assert.equal(await summary(1).innerText(),'合計 1,020')
  await page.keyboard.press('End')
  await page.keyboard.press('Shift+Home')
  await page.keyboard.insertText('10円')
  assert.equal(await summary(1).innerText(),'合計 1,030')
  await loc('tfoot select').nth(1).selectOption('average')
  assert.equal(await summary(1).innerText(),'平均 343.333333')
  await tool('右に列を追加').click()
  assert.equal(await summary(1).innerText(),'平均 343.333333')
  await cell(1,0).click()
  await tool('右に列を追加').click()
  assert.equal(await summary(2).innerText(),'平均 343.333333')
  await cell(1,1).click()
  await tool('行・列の操作').click()
  await tool('列を削除').click()
  assert.equal(await summary(1).innerText(),'平均 343.333333')

  await reset()
  await drag(cell(1,0),cell(2,1))
  assert.equal(await loc('.selectedCell').count(),4)
  const partial=await copy()
  assert.equal(partial.text,'試料A\t1,000\r\n試料B\t２０')
  assert.match(partial.html,/^<table>/)
  await tool('セルを結合').click()
  assert.equal(await cell(1,0).getAttribute('rowspan'),'2')
  assert.equal(await cell(1,0).getAttribute('colspan'),'2')
  assert.match(await cell(1,0).innerText(),/試料B/)
  await tool('セルを分割').click()
  assert.equal(await row(2).locator('td').count(),3)
  await page.keyboard.press('Control+z')
  assert.equal(await cell(1,0).getAttribute('rowspan'),'2')
  await reset()
  await cell(2,1).click()
  await tool('見出し').click()
  await tool('見出し列').click()
  assert.equal(await loc('tbody th').count(),6)
  await tool('見出し').click()
  await tool('見出し行').click()
  assert.equal(await loc('tbody th').count(),4)
  await tool('見出し').click()
  await tool('見出し行').click()
  await tool('見出し').click()
  await tool('見出し列').click()
  assert.equal(await loc('tbody th').count(),3)
  await cell(1,1).click()
  await loc('#table-tools select').selectOption('sum')
  await drag(cell(1,0),cell(2,0))
  for(const [label,value] of [['太字'],['右揃え'],['カスタム文字色','#118822'],['カスタム塗りつぶし','#ffeedd']]){
    await tool('セル書式').click()
    await tool(label).click()
    if(value){
      await page.locator('.custom-color input[type=text]').fill(value)
      await page.locator('.custom-color .primary').click()
    }
  }
  for(const r of [1,2]){
    const attrs=(await table()).content[r].content[0].attrs
    assert.equal(attrs.bold,true)
    assert.equal(attrs.align,'right')
    assert.equal(attrs.color,'#118822')
    assert.equal(attrs.backgroundColor,'#ffeedd')
    assert.equal(await cell(r,0).evaluate(td=>td.style.backgroundColor),'rgb(255, 238, 221)')
  }
  await tool('セルを結合').click()
  await cell(2,0).click()
  const before=await cell(2,1).boundingBox()
  await edge(1,0,'row',40)
  const after=await cell(2,1).boundingBox()
  assert.ok(after.height>=before.height+35)
  const resized=(await table()).content[2].attrs.height
  assert.ok(resized>=before.height+35)
  await edge(2,1,'row',0)
  assert.equal((await table()).content[2].attrs.height,null)
  await edge(1,0,'row',50)
  await edge(2,1,'column',35)
  assert.ok((await cell(2,1).boundingBox()).width>=before.width+26)
  assert.ok((await table()).content[2].content[1].attrs.colwidth[0]>before.width)
  await cell(2,1).click()
  await tool('表全体を選択').click()
  const value=await copy()
  assert.match(value.text,/^項目\t金額\t補足\r\n/)
  assert.match(value.text,/試料A\n試料B/)
  assert.match(value.html,/mso-data-placement:same-cell/)
  assert.match(value.html,/width:\d+px/)
  assert.match(value.html,/height:\d+px/)
  assert.match(value.html,/rowspan="2"/)
  assert.match(value.html,/background-color:#ffeedd/)
  assert.match(value.html,/text-align:right/)
  assert.doesNotMatch(value.text,/\| ---/)
  const expected=await table()
  const duplicate=await page.evaluate(()=>{
    const clipboardData=new DataTransfer(),e=noteEditor
    e.view.dom.dispatchEvent(new ClipboardEvent('copy',{clipboardData,bubbles:true,cancelable:true}))
    e.commands.focus('end')
    e.view.dom.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}))
    return e.getJSON().content.filter(n=>n.type==='table')[1]
  })
  assert.deepEqual(duplicate,expected)
  await page.keyboard.press('Control+z')
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='保存済み')
  await page.reload()
  await summary(1).waitFor()
  assert.equal(await summary(1).innerText(),'合計 1,020')
  assert.deepEqual(await table(),expected)
  const restored=await cell(2,1).boundingBox()
  assert.ok(restored.height>=before.height+45)
  assert.ok(restored.width>=before.width+26)
  assert.deepEqual(errors,[])
  console.log('PASS: table footer, drag resize, merge/split, headers, cell styles, Excel clipboard and reload')
}finally{
  await browser?.close()
  server.stdin.end('\n')
  await exited
}
