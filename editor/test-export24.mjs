// Windowsのダイアログだけを置き換え、認可・画像変換・一時フォルダーへの保存を確認する。
import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {readFile,readdir} from 'node:fs/promises'
import assert from 'node:assert/strict'
import path from 'node:path'

const child=spawn(process.env.POTION_PYTHON||'python',[path.resolve('../scripts/test_server.py'),'--diagram-exports'],{stdio:['pipe','pipe','inherit']})
let browser
try{
  const [data]=await once(child.stdout,'data'),session=JSON.parse(data)
  const folder=path.join(session.root,'exports')
  browser=await chromium.launch({channel:'msedge',headless:true})
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[]
  page.setDefaultTimeout(30000)
  page.on('pageerror',error=>errors.push(error.message))
  if(process.env.POTION_TEST_SOURCE)for(const file of await readdir('src')){
    if(/\.(js|css)$/.test(file))await page.route('**/'+file,route=>route.fulfill({path:path.resolve('src',file)}))
  }
  await page.goto(session.url)
  await page.waitForFunction(()=>document.getElementById('status').textContent==='未入力')
  await page.evaluate(async()=>{
    const {editDiagram}=await import('/diagram-editor.js')
    editDiagram('flowchart TD\n A[受付] --> B{確認}',source=>window.committed=source)
  })
  const dialog=page.locator('.diagram-dialog')
  const write=dialog.getByRole('button',{name:'書き出す',exact:true})
  await page.waitForFunction(()=>document.querySelector('.diagram-header .settings-primary')?.disabled===false)
  assert.equal(await write.evaluate(el=>el.nextElementSibling.textContent),'自動配置')
  async function save(expected){
    await write.click()
    await page.waitForFunction(text=>document.querySelector('.diagram-status').textContent.includes(text),expected)
    assert.equal(await dialog.getAttribute('data-exporting'),'false')
    assert.equal(await page.evaluate(()=>window.committed),undefined)
  }
  await save('キャンセル')
  assert.deepEqual(await readdir(folder),[])
  await dialog.locator('.diagram-node[data-id="A"]').dblclick()
  await dialog.locator('.diagram-inline').fill('出荷依頼')
  await page.keyboard.press('Enter')
  await save('受付.mmd')
  assert.match(await readFile(path.join(folder,'受付.mmd'),'utf8'),/出荷依頼/)
  await save('判定.png')
  await dialog.getByRole('button',{name:'閉じる',exact:true}).click()
  await dialog.waitFor({state:'detached'})
  assert.match(await page.evaluate(()=>window.committed),/出荷依頼/)

  const direct=source=>page.evaluate(async code=>{
    const {exportDiagram}=await import('/diagram-export.js')
    return exportDiagram(code,window.Note.diagramApi)
  },source)
  await direct('pie title 出荷内訳\n "発送" : 41\n "保留" : 9')
  await direct('flowchart LR\n'+Array.from({length:100},(_,i)=>'S'+i+'[工程'+i+'] --> S'+(i+1)).join('\n'))
  await assert.rejects(direct('flowchart TD\n A[未完成'))
  await assert.rejects(direct('a'.repeat(60001)),/60,000/)
  assert.deepEqual((await readdir(folder)).sort(),['受付.mmd','判定.png','集計.jpeg','大規模.png'].sort())

  for(const [name,kind] of [['判定.png','png'],['集計.jpeg','jpeg'],['大規模.png','png']]){
    const bytes=await readFile(path.join(folder,name))
    assert.ok(bytes.length<=8*1024*1024)
    assert.equal(bytes.toString('hex',0,3),kind==='png'?'89504e':'ffd8ff')
    const [width,height,ink]=await page.evaluate(async uri=>{
      const image=new Image()
      image.src=uri
      await image.decode()
      const canvas=document.createElement('canvas')
      canvas.width=image.width;canvas.height=image.height
      const context=canvas.getContext('2d')
      context.drawImage(image,0,0)
      const rgba=context.getImageData(0,0,image.width,image.height).data
      let count=0
      for(let i=0;i<rgba.length;i+=4)if(rgba[i]<160&&rgba[i+1]<160&&rgba[i+2]<160)count++
      return [image.width,image.height,count]
    },'data:image/'+kind+';base64,'+bytes.toString('base64'))
    assert.ok(ink>100&&Math.max(width,height)<=8192&&width*height<=16000000,name)
    if(name==='大規模.png')assert.ok(width>=8191&&width>height)
  }
  assert.deepEqual(errors,[])
  console.log('PASS: cancel / edited Mermaid source / PNG / JPEG / large diagram / invalid syntax')
}finally{
  await browser?.close()
  child.stdin.end('\n')
}
