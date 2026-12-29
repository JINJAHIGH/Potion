// Officeの1件直接取込、改ページ・スライドの選択、結合表・図・リンクの保存を隔離Edgeで確認する。
import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {once} from 'node:events'
import {chromium} from 'playwright'

const python=process.env.POTION_PYTHON||'python'
const files=JSON.parse(execFileSync(python,['-c',[
  'import sys,json,base64',
  "sys.path[:0]=['..','../tests']",
  'from test_office import xlsx,docx,pptx',
  'print(json.dumps([base64.b64encode(b).decode() for b in [xlsx(),docx(),pptx()]]))',
].join('\n')],{windowsHide:true}))
const server=spawn(python,['../scripts/test_server.py'],{stdio:['pipe','pipe','inherit'],windowsHide:true})
const exited=once(server,'exit')
let browser
try{
  const {url}=JSON.parse((await once(server.stdout,'data'))[0])
  browser=await chromium.launch({channel:'msedge',headless:true})
  const page=await browser.newPage({reducedMotion:'reduce'})
  const errors=[],requests=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('https://example.invalid/**',route=>{requests.push('external');return route.abort()})
  await page.goto(url)
  await page.locator('.tab-select[aria-selected=true]').waitFor()
  const choose=async (name,data)=>{
    await page.keyboard.press('Control+o')
    await page.locator('#import-dialog input[type=file]').setInputFiles({
      name,buffer:Buffer.from(data,'base64'),mimeType:'application/octet-stream',
    })
  }
  const pick=async unit=>{
    const dialog=page.locator('.excel-picker')
    await dialog.waitFor()
    assert.ok((await dialog.locator('h2').innerText()).includes(unit))
    const boxes=dialog.locator('.sheet-list input')
    assert.equal(await boxes.count(),2)
    await boxes.first().uncheck()
    await dialog.locator('.primary').click()
  }
  const saved=()=>page.waitForFunction(()=>document.querySelector('#status').textContent==='保存済み')
  await choose('成功.xlsx',files[0])
  await page.getByText('単独シート',{exact:true}).first().waitFor()
  assert.equal(await page.locator('.excel-picker').count(),0)
  await saved()
  await choose('配布用.docx',files[1])
  await pick('ページ')
  await page.locator('.tiptap h2').filter({hasText:'貸出手順'}).waitFor()
  await saved()
  assert.equal(await page.locator('.tiptap td[rowspan="2"]').innerText(),'青')
  assert.equal(await page.locator('.tiptap td[colspan="2"]').innerText(),'品目 & 台数')
  assert.equal(await page.locator('.tiptap a[href="https://example.invalid/stock"]').innerText(),'参照先')
  assert.equal(await page.locator('.tiptap img').count(),1)
  assert.equal(await page.getByText('先頭ページ').count(),0)
  await page.evaluate(data=>{
    const transfer=new DataTransfer()
    transfer.items.add(new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],'集計用.pptx'))
    document.querySelector('.tiptap').dispatchEvent(new DragEvent('drop',{dataTransfer:transfer,bubbles:true,cancelable:true}))
  },files[2])
  await pick('スライド')
  await page.locator('.tiptap h2').filter({hasText:'集計'}).waitFor()
  await page.keyboard.press('Control+s')
  await saved()
  await page.reload()
  await page.locator('.tiptap h2').filter({hasText:'集計'}).waitFor()
  assert.equal(await page.getByText('最初のスライド').count(),0)
  assert.equal(await page.locator('.tiptap a[href="https://example.invalid/ledger"]').innerText(),'台帳')
  assert.equal(await page.locator('.tiptap [colspan="2"]').innerText(),'備品')
  await page.waitForFunction(()=>[...document.querySelectorAll('.tiptap img')].filter(i=>i.naturalWidth>0).length===2)
  assert.deepEqual(requests,[])
  assert.deepEqual(errors,[])
  console.log('PASS: single Excel, selected Word pages and PowerPoint slides, links, merged tables, photos, shapes and reload')
}finally{
  await browser?.close()
  server.stdin.end('\n')
  await exited
}
