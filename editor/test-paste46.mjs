// 隔離Edgeでクリップボードの形式と貼り付け後の文書構造を確認する。
import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'

const server=spawn(process.env.POTION_PYTHON||'python',['../scripts/test_server.py'],{stdio:['pipe','pipe','inherit']})
const exited=once(server,'exit')
let browser
try{
  const {url}=JSON.parse((await once(server.stdout,'data'))[0])
  browser=await chromium.launch({channel:'msedge',headless:true})
  const page=await browser.newPage({permissions:['clipboard-read','clipboard-write'],reducedMotion:'reduce'})
  const errors=[]
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
  page.setDefaultTimeout(8000)
  await page.goto(url)
  await page.waitForFunction(()=>document.getElementById('status').textContent==='未入力')
  await page.locator('.tiptap p').first().click()
  const key=k=>page.keyboard.press(k)
  const reset=async()=>{await page.evaluate(()=>noteEditor.chain().setContent({type:'doc',content:[{type:'pageTitle'},{type:'paragraph'}]}).focus('end').run());await page.locator('.tiptap p').last().click()}
  const paste=async(text,plain=false)=>{
    await page.evaluate(value=>navigator.clipboard.writeText(value),text)
    await key(plain?'Control+Shift+v':'Control+v')
    await page.waitForTimeout(120)
  }
  const doc=()=>page.evaluate(()=>noteEditor.getJSON().content.slice(1))
  for(const text of ['-a\n\n-b\n\n-c','- a\n- b\n- c']){
    await reset();await paste(text)
    assert.equal((await doc())[0].type,'bulletList')
    assert.deepEqual(await page.locator('.tiptap li').allTextContents(),['a','b','c'])
  }
  await reset()
  await paste('## 見出し\n\n**強調** と [リンク](https://example.invalid/)')
  assert.equal((await doc())[0].type,'heading')
  assert.equal(await page.locator('.tiptap strong').textContent(),'強調')
  await page.locator('.tiptap h2').click()
  await key('Home');await key('Shift+End')
  await page.locator('#bubble [data-format=type]').waitFor()
  assert.equal(await page.locator('#bubble [data-format=type]').textContent(),'見出し2')
  if(process.env.POTION_CAPTURE)await page.locator('#bubble').screenshot({path:'../build/bubble46.png'})
  await reset();await paste('-a\n-b\n**太字**',true)
  assert.equal(await page.locator('.tiptap li,.tiptap strong').count(),0)
  assert.match(await page.locator('.tiptap').textContent(),/\*\*太字\*\*/)
  await reset()
  await page.evaluate(()=>{
    noteEditor.chain().insertContent('コピー').setTextSelection({from:3,to:6}).toggleBold().toggleUnderline().run()
  })
  await key('Control+c')
  const clip=await page.evaluate(async()=>({text:await navigator.clipboard.readText(),types:(await navigator.clipboard.read())[0].types}))
  assert.equal(clip.text,'**コピー**')
  assert.ok(!clip.types.includes('text/html'))
  await reset();await key('Control+v')
  assert.equal(await page.locator('.tiptap u').count(),1)
  await reset();await key('Control+Shift+v')
  assert.equal(await page.locator('.tiptap strong,.tiptap u').count(),0)
  await page.evaluate(()=>noteEditor.commands.setContent({type:'doc',content:[
    {type:'pageTitle'},
    {type:'callout',attrs:{tone:'blue',icon:'💡'},content:[{type:'paragraph',content:[{type:'text',text:'注意',marks:[{type:'bold'}]}]}]},
    {type:'paragraph'}]}))
  await page.locator('.callout-body p').click({button:'right'})
  await page.locator('#menu').getByText('コピー',{exact:true}).first().click()
  await page.locator('.tiptap > p').last().click()
  await key('Control+v')
  await page.waitForFunction(()=>document.querySelectorAll('.note-callout[data-tone=blue] strong').length===2)
  assert.deepEqual((await doc())[0],(await doc())[1])
  await key('Escape')
  await page.locator('#page-menu').click()
  await page.locator('#menu').getByText('外観とレイアウト',{exact:true}).click()
  await page.locator('.page-flyout').waitFor()
  if(process.env.POTION_CAPTURE)await page.screenshot({path:'../build/menu46.png',clip:{x:675,y:0,width:605,height:680}})
  await page.locator('.action-search input').fill('複製')
  assert.equal(await page.locator('.action-list button').count(),1)
  await key('Escape')
  assert.deepEqual(errors,[])
  console.log('PASS Markdown, plain paste, local styles, selection toolbar and page actions')
}finally{await browser?.close();server.stdin.end('\n');await exited}
