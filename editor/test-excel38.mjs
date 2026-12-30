// 架空の帳票をメモリ上で作成し、隔離したEdgeと試験用保管庫で確認する。
import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {once} from 'node:events'
import {readFile,readdir} from 'node:fs/promises'
import path from 'node:path'
import {chromium} from 'playwright'

const python=process.env.POTION_PYTHON||'python'
const buffer=execFileSync(python,['-c',String.raw`
import io, sys
from openpyxl import Workbook
from openpyxl.drawing.image import Image
from openpyxl.styles import Font

book = Workbook()
sheet = book.active
sheet.title = '手順'
sheet['A1'] = '備品貸出の手順'
sheet['A1'].font = Font(size=20, bold=True)
sheet['A3'] = '貸出前の確認'
sheet['A3'].font = Font(size=14, bold=True)
sheet['A4'] = '・在庫を調べる'
sheet['A4'].hyperlink = 'https://example.invalid/stock'
sheet['A17'] = '=HYPERLINK("#手順!B13","返却手順へ")'
sheet['A5'] = '・返却日を記入する'
sheet['A7'], sheet['B7'] = '品名', '備考'
sheet['A7'].font = sheet['B7'].font = Font(bold=True)
sheet['A8'], sheet['B8'] = 'ペン', '赤|青\n予備あり'
sheet['A9'], sheet['B9'] = '定規', '透明'
sheet.add_image(Image('../assets/potion-purple-48.png'), 'A11')
sheet['B13'], sheet['C14'] = '■ 返却', '◆ 数量'
sheet['A15'] = '返却時に数量を確認します。'
book.create_sheet('除外用')['A1'] = '取り込まない行'
book.create_sheet('非表示').sheet_state = 'hidden'
output = io.BytesIO()
book.save(output)
sys.stdout.buffer.write(output.getvalue())
`],{windowsHide:true})
function macroBook(kind){
  return execFileSync(python,['-c',String.raw`
import io, sys, zipfile
output = io.BytesIO()
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as src, zipfile.ZipFile(output,'w') as dest:
    for path in src.namelist():
        content = src.read(path)
        if path == '[Content_Types].xml':
            content = content.replace(b'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
                                      f'application/vnd.ms-excel.{sys.argv[1]}.macroEnabled.main+xml'.encode())
        dest.writestr(path, content)
sys.stdout.buffer.write(output.getvalue())
`,kind],{input:buffer,windowsHide:true})
}
const addin=macroBook('addin')
const name='備品一覧.xlsx',mimeType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const server=spawn(python,[path.resolve('../scripts/test_server.py')],{stdio:['pipe','pipe','inherit'],windowsHide:true})
const exited=once(server,'exit')
let browser
try{
  const startup=await Promise.race([once(server.stdout,'data'),exited.then(()=>null)])
  if(!startup)throw Error('試験サーバーを開始できませんでした。')
  const {url,root}=JSON.parse(startup[0])
  browser=await chromium.launch({channel:'msedge',headless:true})
  const page=await browser.newPage()
  const errors=[],requests=[]
  page.on('pageerror',error=>errors.push(error.message))
  await page.route('https://example.invalid/**',route=>{requests.push('external');return route.abort()})
  await page.goto(url)
  await page.locator('.tab-select[aria-selected=true]').waitFor()
  const saved=()=>page.waitForFunction(()=>document.querySelector('#status').textContent==='保存済み')
  const choose=async file=>{
    await page.keyboard.press('Control+o')
    await page.locator('#import-dialog input[type=file]').setInputFiles(file)
  }
  async function checkDocument(){
    await page.locator('.page-title').filter({hasText:'備品貸出の手順'}).waitFor()
    assert.equal(await page.getByText('取り込まない行').count(),0)
    assert.equal(await page.locator('.external-tab').count(),0)
    assert.equal(await page.locator('.tiptap h2').filter({hasText:'貸出前の確認'}).count(),1)
    assert.equal(await page.locator('.tiptap h4').filter({hasText:'数量'}).count(),1)
    assert.deepEqual(await page.locator('.tiptap ul li').allTextContents(),['在庫を調べる','返却日を記入する'])
    assert.equal(await page.locator('.tiptap table').count(),1)
    assert.deepEqual(await page.locator('.tiptap th').allTextContents(),['品名','備考'])
    const cells=await page.locator('.tiptap td').allInnerTexts()
    assert.deepEqual(cells.map(text=>text.trim().replace(/\n+/g,'\n')),['ペン','赤|青\n予備あり','定規','透明'])
    await page.locator('.tiptap .image-block img').waitFor()
    assert.equal(await page.locator('.tiptap a[href="https://example.invalid/stock"]').textContent(),'在庫を調べる')
    assert.equal(await page.locator('.tiptap a[href="#potion-heading-2"]').textContent(),'返却手順へ')
    assert.equal(await page.locator('.image-block img').evaluate(image=>image.naturalWidth),48)
    assert.match(await page.locator('.tiptap').innerText(),/返却時に数量を確認します。/)
  }

  async function pick(){
    const dialog=page.locator('.excel-picker')
    await dialog.waitFor()
    assert.equal(await dialog.locator('.sheet-list input').count(),2)
    await dialog.locator('.sheet-all input').uncheck()
    assert.ok(await dialog.locator('.primary').isDisabled())
    await dialog.locator('.sheet-list input').first().check()
    await dialog.locator('.primary').click()
  }
  await choose({name,mimeType,buffer})
  await page.locator('.excel-picker button').first().click()
  await choose({name:'集計.xls',mimeType:'application/vnd.ms-excel',buffer:await readFile('../tests/fixtures/summary.xls')})
  await pick()
  await page.locator('.page-title').filter({hasText:'月次集計'}).waitFor()
  await saved()
  assert.match(await page.locator('.tiptap').innerText(),/42.5%/)
  assert.doesNotMatch(await page.locator('.tiptap').innerText(),/隠し|別の内容/)
  await choose({name:'備品一覧.XLSM',mimeType:'application/vnd.ms-excel.sheet.macroEnabled.12',buffer:macroBook('sheet')})
  await pick()
  await checkDocument()
  await saved()
  await page.reload()
  await checkDocument()
  await page.locator('.tiptap a[href="#potion-heading-2"]').click({modifiers:['Control']})
  await page.waitForFunction(()=>window.noteEditor.state.selection.$from.parent.textContent==='返却')
  await page.keyboard.press('Control+Shift+s')
  await page.waitForFunction(()=>document.querySelector('#notice-text').textContent.startsWith('書き出しました'))
  const folder=path.join(root,'exports')
  const [filename]=(await readdir(folder)).filter(file=>file.endsWith('.md'))
  const markdown=await readFile(path.join(folder,filename),'utf8')
  assert.match(markdown,/^# 備品貸出の手順$/m)
  assert.match(markdown,/^## 貸出前の確認$/m)
  assert.match(markdown,/^#### 数量$/m)
  assert.match(markdown,/^- \[在庫を調べる\]\(https:\/\/example\.invalid\/stock\)$/m)
  assert.ok(markdown.includes('[返却手順へ](#potion-heading-2)'))
  assert.match(markdown,/data:image\/png;base64,/)
  console.log('PASS: Excel file picker, headings, list, table, PNG, reload and Markdown export')

  await choose({name:'別紙.md',mimeType:'text/markdown',buffer:Buffer.from('# 別紙\n\n![説明](https://example.invalid/sample.png)')})
  await page.locator('.safe-import [value=safe]').click()
  await page.locator('.page-title').filter({hasText:'別紙'}).waitFor()
  await saved()
  assert.equal(await page.locator('.tiptap img').count(),0)
  assert.match(await page.locator('.tiptap').innerText(),/example\.invalid\/sample\.png/)

  // ドロップ元はEdgeの隔離領域。実際に書き込み可能なハンドルを渡し、保存後の原本を照合する。
  await page.evaluate(async({name,data})=>{
    const handle=await (await navigator.storage.getDirectory()).getFileHandle(name,{create:true})
    const stream=await handle.createWritable()
    await stream.write(Uint8Array.from(atob(data),char=>char.charCodeAt(0)))
    await stream.close()
    const dataTransfer=new DataTransfer()
    dataTransfer.items.add(await handle.getFile())
    const original=DataTransferItem.prototype.getAsFileSystemHandle
    DataTransferItem.prototype.getAsFileSystemHandle=async()=>handle
    try{
      document.querySelector('.tiptap').dispatchEvent(new DragEvent('drop',{dataTransfer,bubbles:true,cancelable:true}))
    }finally{DataTransferItem.prototype.getAsFileSystemHandle=original}
  },{name:'備品一覧.xlam',data:addin.toString('base64')})
  await pick()
  await checkDocument()
  assert.equal(await page.locator('#auto-save').isChecked(),false)
  await page.locator('.tiptap p').filter({hasText:'返却時に数量を確認します。'}).click()
  await page.keyboard.press('End')
  await page.keyboard.insertText('確認済み')
  await page.keyboard.press('Control+s')
  await saved()
  await page.reload()
  await checkDocument()
  assert.match(await page.locator('.tiptap').innerText(),/返却時に数量を確認します。確認済み/)
  const original=await page.evaluate(async name=>{
    const handle=await (await navigator.storage.getDirectory()).getFileHandle(name)
    return [...new Uint8Array(await (await handle.getFile()).arrayBuffer())]
  },'備品一覧.xlam')
  assert.deepEqual(Buffer.from(original),addin)
  assert.deepEqual(requests,[])
  assert.deepEqual(errors,[])
  console.log('PASS: simulated Excel drop, saved copy, unchanged original and no remote Markdown image fetch')
}finally{
  await browser?.close()
  server.stdin.end('\n')
  await exited
}
