// 個人ノートを使わずに、各図種の操作からMermaid再描画までを確認する。
import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'
import path from 'node:path'
const child=spawn(process.env.POTION_PYTHON||'python',[path.resolve('../scripts/test_server.py')],{stdio:['pipe','pipe','inherit']})
let browser
try{
  const [data]=await once(child.stdout,'data')
  browser=await chromium.launch({channel:'msedge',headless:true})
  const page=await browser.newPage({viewport:{width:1440,height:950}})
  page.setDefaultTimeout(10000)
  const errors=[]
  page.context().on('weberror',e=>errors.push(e.error().message))
  await page.goto(JSON.parse(data).url)
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='未入力')
  const kinds=await page.evaluate(async()=>(await import('/diagram-catalog.js')).diagramCatalog.slice(1).map(([kind,,code])=>[kind,code]))
  const dialog=page.locator('.diagram-dialog'),view=dialog.locator('.diagram-data-view')
  const open=async source=>{
    await page.evaluate(async code=>{
      const {editDiagram}=await import('/diagram-editor.js')
      window.savedDiagram=null
      editDiagram(code,result=>window.savedDiagram=result)
    },source)
    await view.locator('svg').waitFor()
  }
  const close=async()=>{
    await dialog.locator('.diagram-header').getByRole('button',{name:'閉じる',exact:true}).click()
    await dialog.waitFor({state:'detached'})
    return page.evaluate(()=>window.savedDiagram)
  }
  const button=name=>dialog.getByRole('button',{name,exact:true})
  const toolbar=dialog.locator('.diagram-data-toolbar')
  const input=name=>dialog.getByLabel(name,{exact:true})
  const draw=async action=>{
    const id=await view.locator('svg').getAttribute('id')
    await action()
    await page.waitForFunction(id=>document.querySelector('.diagram-data-view svg')?.id!==id,id)
    assert.equal(await view.locator('.diagram-error').count(),0,await dialog.locator('.diagram-status').textContent())
  }
  for(const [kind,code] of kinds){
    await open(code)
    assert.ok(await view.locator('[data-shape-name]').count(),kind+' で種別が取得できる')
    assert.equal(await dialog.locator('.diagram-statement [aria-label="コード"]').count(),0)
    await view.focus()
    await page.keyboard.press('Control+a')
    assert.equal(await view.locator('[data-row]:not(.selected)').count(),0)
    await page.keyboard.press('Escape')
    assert.equal(await view.locator('.selected').count(),0)
    await draw(()=>toolbar.getByRole('button').first().click())
    const saved=await close()
    assert.ok(saved&&saved!==code,kind+' で追加して本文に反映できる')
    await page.evaluate(async source=>(await import('/diagrams.js')).renderDiagram(source).then(()=>true),saved)
  }
  console.log('PASS 25図種の全選択、解除、追加、本文への反映、再描画')

  // 全てのパレット部品と図種別の追加ボタンを、それぞれ見本から単独で検証。
  const checks=await page.evaluate(async()=>{
    const {diagramCatalog}=await import('/diagram-catalog.js')
    const {editData,uniquePart}=await import('/diagram-data.js')
    const {renderDiagram}=await import('/diagrams.js')
    const el=(tag,cls,text)=>{
      const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n
    }
    const make=(label,run)=>{const b=el('button','',label);b.type='button';b.onclick=run;return b}
    let count=0
    const errors=[]
    for(const [kind,,source,examples] of diagramCatalog.slice(1)){
      const cards=el('div'),inspector=el('div'),status=el('p')
      let code
      const create=()=>{
        cards.replaceChildren();code=''
        return editData({cards,inspector,make,el,status,source,kind,resize(){},fit(){},change(s){code=s}})
      }
      let editor=create()
      const actions=[...cards.querySelectorAll('.diagram-data-toolbar button')].map(b=>b.textContent).filter(name=>name.includes('追加'))
      editor.dispose()
      for(const [name,example] of [...examples,...actions.map(name=>[name,null])]){
        editor=create()
        if(example)editor.add(uniquePart(source,example,kind))
        else [...cards.querySelectorAll('.diagram-data-toolbar button')].find(b=>b.textContent===name).click()
        editor.dispose()
        try{
          count++
          if(!code)throw Error('追加できません')
          await renderDiagram(code)
        }catch(e){errors.push([kind,name,e.message])}
      }
    }
    return {count,errors}
  })
  assert.deepEqual(checks.errors,[])
  console.log('PASS '+checks.count+'件のパレット部品・追加ボタンを同梱エンジンで描画')

  await open('classDiagram\n  class Item\n  class Order\n  %% 未知の行を保持')
  await view.locator('text.title').first().hover()
  assert.equal(await dialog.getByRole('tooltip').textContent(),'クラス')
  await button('線でつなぐ').click()
  await view.locator('text.title').first().click()
  await draw(()=>view.locator('text.title').last().click())
  await view.locator('text.title').first().click()
  await draw(()=>button('属性を追加').click())
  const area=await view.boundingBox()
  await page.mouse.move(area.x+4,area.y+4);await page.mouse.down()
  await page.mouse.move(area.x+area.width-4,area.y+area.height-4,{steps:8});await page.mouse.up()
  assert.ok(await view.locator('g.node.selected').count()===2)
  assert.ok(await dialog.locator('.diagram-selection-count').isVisible())
  await page.keyboard.press('Escape')
  await view.locator('text.title').first().click()
  await draw(()=>page.keyboard.press('Delete'))
  assert.equal(await view.locator('g.node').count(),1)
  assert.equal(await view.locator('g.edge').count(),0)
  assert.match(await close(),/%% 未知の行を保持/)
  console.log('PASS 種別ホバー・図上接続・属性追加・矩形選択・関連の連動削除・コメント保持')

  for(const [kind,action] of [
    ['xychart-beta',()=>button('項目を追加').click()],
    ['radar-beta',()=>button('項目を追加').click()],
    ['gantt',()=>input('進捗').first().selectOption('done')],
    ['erDiagram',()=>dialog.locator('.diagram-data-grid').getByLabel('線の種類').first().selectOption('||--||')],
    ['kanban',async()=>{await view.locator('g.node text').first().click();await input('移動先').selectOption({label:'完了'})}],
    ['requirementDiagram',async()=>{await input('名前').first().fill('通知要件');await page.keyboard.press('Enter')}],
    ['packet-beta',async()=>{await view.locator('.packetLabel').first().click();await input('ビット数').fill('4');await input('ビット数').blur()}]
  ]){
    const code=kinds.find(([k])=>k===kind)[1]
    await open(code);await draw(action)
    const result=await close()
    assert.ok(result&&result!==code,kind)
    if(kind==='kanban')assert.ok(result.indexOf('done[')<result.indexOf('task1['))
    if(kind==='requirementDiagram')assert.match(result,/satisfies -> "通知要件"/)
    if(kind==='packet-beta')assert.match(result,/0-3: "Header"[\s\S]*4-27: "Data"/)
  }
  console.log('PASS 系列と軸の連動、進捗、関連、列移動、要件名更新、ビット位置')

  // 本文から子ウィンドウへ移し、図の上で編集してページ保存後に再読込み。
  await page.evaluate(()=>noteEditor.commands.setContent({type:'doc',content:[
    {type:'pageTitle',content:[{type:'text',text:'非フロー編集'}]},
    {type:'codeBlock',attrs:{language:'mermaid'},content:[{type:'text',text:'sequenceDiagram\nparticipant A as 担当者\nparticipant B as 承認者\nA->>B: 依頼'}]}
  ]}))
  const saved=()=>page.waitForFunction(()=>document.querySelector('#status').textContent==='保存済み')
  await saved();await page.locator('.mermaid-edit').click()
  const created=page.context().waitForEvent('page')
  await button('別ウィンドウで開く').click()
  const detached=await created
  await detached.locator('.diagram-data-view .messageText').dblclick()
  await detached.getByLabel('図上で編集').fill('見積確認')
  await detached.keyboard.press('Enter')
  await detached.locator('.diagram-header').getByRole('button',{name:'閉じる',exact:true}).click()
  await page.waitForFunction(()=>noteEditor.getText().includes('見積確認'))
  await saved();await page.reload();await saved()
  assert.ok(await page.evaluate(()=>noteEditor.getText().includes('見積確認')))
  assert.deepEqual(errors,[])
  console.log('PASS 別画面から実図の直接編集・ページ保存・再読込み')
}finally{
  await browser?.close()
  child.stdin.end('\n')
  await once(child,'exit')
}
