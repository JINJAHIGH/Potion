// 色の選択と表の安全なMarkdown再読込を隔離Edgeで確認。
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
  const page=await browser.newPage({reducedMotion:'reduce'})
  page.setDefaultTimeout(6000)
  await page.goto(url)
  const loc=s=>page.locator(s)
  await loc('.tab-select[aria-selected=true]').waitFor()
  const content=[
    {type:'pageTitle',content:[{type:'text',text:'色の試験'}]},
    {type:'paragraph',content:[{type:'text',text:'テスト文字'}]},
    {type:'callout',content:[{type:'paragraph',content:[{type:'text',text:'注意'}]}]},
  ]
  await page.evaluate(content=>noteEditor.commands.setContent({type:'doc',content}),content)
  async function setColor(value){
    await loc('.custom-color input[type=text]').fill(value)
    await loc('.custom-color .primary').click()
  }
  for(const [key,value] of [['color','#284687'],['highlight','F7DEBA']]){
    await loc('.tiptap > p').first().click()
    await page.keyboard.press('Home')
    await page.keyboard.press('Shift+End')
    await loc('#bubble [data-format='+key+']').click()
    await loc('#menu').getByText('カスタム色').click()
    await setColor(value)
  }
  await loc('.callout-tone').click()
  await loc('.callout-style [title="背景色・カスタム色"]').click()
  await setColor('#cddef4')
  await loc('.callout-style .primary').click()
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='保存済み')
  await page.reload()
  await loc('.note-callout[data-tone="#cddef4"]').waitFor()
  const colors=await page.evaluate(()=>noteEditor.getJSON().content[1].content[0].marks.map(m=>m.attrs.color))
  assert.deepEqual(colors.sort(),['#284687','#f7deba'])
  const parse=s=>page.evaluate(s=>Note.fromMarkdown(s,'table.md').content[1],s)
  const example='<table data-calculations="[&quot;sum&quot;]"><tr><th>金額</th></tr><tr><td style="font-weight:bold;background-color:#ddffcc">32</td></tr><tfoot><tr><td>合計 32</td></tr></tfoot></table>'
  const table=await parse(example)
  assert.equal(table.type,'table')
  assert.equal(table.content.length,2)
  assert.deepEqual(table.attrs.calculations,['sum'])
  assert.equal(table.content[1].content[0].attrs.bold,true)
  assert.equal(table.content[1].content[0].attrs.backgroundColor,'#ddffcc')
  assert.equal((await parse(example.replace('32','<img src="https://example.invalid/"/>'))).type,'paragraph')
  assert.equal((await parse(example.replace('32','<script>1</script>'))).type,'paragraph')
  assert.equal((await parse(example.replace('32','<a href="javascript:alert(1)">x</a>'))).type,'paragraph')
  assert.equal((await parse('~~~html\n'+example+'\n~~~')).type,'codeBlock')
  console.log('PASS: custom text, background and callout, reload, table calculations and unsafe markup')
}finally{
  await browser?.close()
  server.stdin.end('\n')
  await exited
}
