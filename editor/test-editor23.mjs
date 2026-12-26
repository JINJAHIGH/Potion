import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'
import path from 'node:path'

const child=spawn(process.env.POTION_PYTHON||'python',[path.resolve('../scripts/test_server.py')],{stdio:['pipe','pipe','inherit']})
let browser
try{
  const [data]=await once(child.stdout,'data'),session=JSON.parse(data)
  browser=await chromium.launch({channel:'msedge',headless:true})
  const page=await browser.newPage({viewport:{width:1340,height:950}}),errors=[]
  page.setDefaultTimeout(15000)
  page.on('pageerror',error=>errors.push(error.message))
  if(process.env.POTION_TEST_SOURCE)for(const file of ['app.js','editor.js','settings.js','toc.js','editor.css']){
    await page.route('**/'+file,route=>route.fulfill({path:path.resolve('src',file)}))
  }
  await page.goto(session.url)
  const saved=()=>page.waitForFunction(()=>document.querySelector('#status').textContent==='保存済み')
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='未入力')
  const sidebar=async(target,item)=>{
    await page.locator(target).click({button:'right'})
    await page.locator('#sidebar-menu button').filter({hasText:item}).click()
  }
  page.once('dialog',dialog=>dialog.accept('業務手順'))
  await sidebar('#pages-label','フォルダ作成')
  page.once('dialog',dialog=>dialog.accept('日次作業'))
  await sidebar('.folder-row','フォルダ作成')
  await sidebar('.folder-row:has-text("日次作業")','ファイル作成')
  await page.waitForFunction(()=>[...document.querySelectorAll('.tree-row')].some(row=>row.style.getPropertyValue('--depth')==='2'))
  const guides=await page.locator('.tree-row').evaluateAll(rows=>rows.map(row=>{
    const style=getComputedStyle(row,'::before')
    return [Number(row.style.getPropertyValue('--depth')),parseFloat(style.width),style.backgroundImage]
  }))
  assert.ok(guides.some(([depth,width,image])=>depth===1&&width===14&&image.includes('repeating-linear-gradient')))
  assert.ok(guides.some(([depth,width])=>depth===2&&width===28))
  await page.locator('#sidebar-pin').click()
  assert.equal(await page.locator('.folder-row').first().evaluate(node=>getComputedStyle(node.parentElement,'::before').content),'none')
  await page.locator('#sidebar-toggle').dblclick()

  await page.evaluate(()=>{
    const text=value=>[{type:'text',text:value}]
    noteEditor.commands.setContent({type:'doc',content:[
      {type:'pageTitle',content:text('当日集計')},{type:'tableOfContents'},
      {type:'heading',attrs:{level:1},content:text('集計対象')},
      {type:'paragraph',content:text('申請済みの明細を抽出')},
      {type:'details',attrs:{open:false},content:[
        {type:'detailsSummary',content:text('補足')},
        {type:'detailsContent',content:[{type:'heading',attrs:{level:2},content:text('例外処理')}]}
      ]},
      {type:'codeBlock',attrs:{language:'mermaid'}},
      {type:'codeBlock',attrs:{language:'python',lines:true},content:text('print(1)\nprint(2)')},
      {type:'codeBlock',attrs:{language:'markdown'},content:text('## 集計')},
      {type:'codeBlock',attrs:{language:'mermaid'},content:text('flowchart TD\n  A --> B')}
    ]})
  })
  const paragraph=page.locator('.tiptap > p').first()
  const font=()=>paragraph.evaluate(p=>[getComputedStyle(p).fontFamily,getComputedStyle(p).fontSize])
  const initial=await font()
  await page.locator('#page-menu').click()
  await page.locator('#menu .menu-item').filter({hasText:'外観とレイアウト'}).click()
  await page.locator('.font-options button[title="明朝"]').click()
  assert.match((await font())[0],/Yu Mincho/)
  await page.locator('.font-options button[title="等幅"]').click()
  assert.match((await font())[0],/Consolas/)
  await page.locator('.font-options button[title="標準"]').click()
  assert.deepEqual(await font(),initial)
  await page.locator('.font-options button[title="明朝"]').click()
  await page.locator('#menu .menu-item').filter({hasText:'文字を小さく'}).click()
  assert.equal((await font())[1],'14px')
  await page.keyboard.press('Escape')
  await saved();await page.reload();await saved()
  assert.match(await page.locator('#crumb').innerText(),/業務手順\/日次作業\//)
  assert.match((await font())[0],/Yu Mincho/)
  assert.equal((await font())[1],'14px')
  console.log('PASS folder guides, font and small text persist')

  await page.locator('.toc-block a').last().click()
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('[data-type=details] h2')).backgroundColor!=='rgba(0, 0, 0, 0)')
  assert.ok(await page.locator('[data-type=details] h2').isVisible())
  await page.evaluate(()=>document.body.classList.add('no-motion'))
  await page.locator('#outline-bar').hover();await page.locator('#outline-bar a').first().click()
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('.tiptap > h1:not(.page-title)')).backgroundColor!=='rgba(0, 0, 0, 0)')
  assert.equal(await page.locator('[data-type=details] h2').evaluate(h=>getComputedStyle(h).backgroundColor),'rgba(0, 0, 0, 0)')
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('.tiptap > h1:not(.page-title)')).backgroundColor==='rgba(0, 0, 0, 0)')
  await page.evaluate(()=>document.body.classList.remove('no-motion'))
  console.log('PASS both TOCs, collapsed heading, reduced motion and timed highlight')

  const blocks=page.locator('.code-block')
  assert.equal(await page.locator('.code-actions > .preview-zoom:first-child').count(),4)
  assert.ok(await blocks.first().evaluate(b=>parseFloat(getComputedStyle(b).borderWidth)>=1))
  await blocks.first().hover()
  await page.screenshot({path:'../build/editor23.png'})
  for(const [index,target] of [[1,'pre code'],[2,'.mermaid-preview h2'],[3,'.mermaid-preview svg']]){
    const block=blocks.nth(index),node=block.locator(target)
    await node.waitFor()
    const size=()=>node.evaluate(e=>e.tagName==='svg'?e.getBoundingClientRect().width:parseFloat(getComputedStyle(e).fontSize))
    const before=await size()
    await block.hover()
    await block.locator('.preview-zoom [title="拡大"]').click()
    assert.ok(await size()>before*1.2,target+' が拡大する')
    await block.locator('.preview-zoom [title="倍率を戻す"]').click()
    assert.equal(await size(),before)
  }
  console.log('PASS empty frame, text, Markdown and Mermaid zoom/reset')

  // 画像のデコード完了だけを遅延。PNGの取込・保存・再読込は実処理。
  const bytes=await page.evaluate(()=>{
    noteEditor.commands.focus('end')
    const gate=new Promise(resolve=>window.releaseImage=resolve)
    const decode=HTMLImageElement.prototype.decode
    HTMLImageElement.prototype.decode=async function(){
      if(this.closest('.image-block'))await gate
      return decode.call(this)
    }
    const canvas=document.createElement('canvas')
    canvas.width=3200;canvas.height=2200
    return canvas.toDataURL().split(',')[1]
  })
  await page.locator('#image-file').setInputFiles({name:'集計結果.png',mimeType:'image/png',buffer:Buffer.from(bytes,'base64')})
  await page.locator('.image-loading').waitFor()
  assert.equal(await page.locator('.image-loading').innerText(),'読み込み中')
  assert.equal(await page.locator('.image-block img').isVisible(),false)
  assert.match(await paragraph.innerText(),/申請済み/)
  await page.evaluate(()=>{window.printed=false;window.print=()=>window.printed=true})
  await page.locator('#page-menu').click()
  await page.locator('#menu .menu-item').filter({hasText:'書き出す'}).click()
  await page.locator('#menu .menu-item').filter({hasText:'PDF'}).click()
  await saved()
  assert.equal(await page.evaluate(()=>window.printed),false)
  await page.evaluate(()=>window.releaseImage())
  await page.waitForFunction(()=>window.printed)
  await page.locator('.image-block img').waitFor()
  assert.equal(await page.locator('.image-loading').isVisible(),false)
  await page.reload();await saved()
  await page.evaluate(()=>Note.imagesReady())
  assert.equal(await page.locator('.image-block img').evaluate(img=>img.naturalWidth),3200)
  assert.equal(await page.locator('.mermaid-preview svg').count(),1)
  assert.deepEqual(errors,[])
  console.log('PASS deferred large image, save during decode, print readiness and reload')
}finally{
  await browser?.close()
  child.stdin.end('\n')
  await once(child,'exit')
}
