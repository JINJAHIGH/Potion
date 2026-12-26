// 隔離サーバーの実ファイルと、Edgeのテスト用ファイルハンドルで確認する。
import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {readFile,writeFile,readdir} from 'node:fs/promises'
import assert from 'node:assert/strict'
import path from 'node:path'

const child=spawn(process.env.POTION_PYTHON||'python',[path.resolve('../scripts/test_server.py'),'--external'],{stdio:['pipe','pipe','inherit']})
let browser,page
try{
  const [data]=await once(child.stdout,'data'),session=JSON.parse(data)
  const filename=path.join(session.root,'引継ぎ.md'),read=()=>readFile(filename,'utf8')
  const initial=await read()
  browser=await chromium.launch({channel:'msedge',headless:true})
  page=await browser.newPage({viewport:{width:1280,height:900}});page.setDefaultTimeout(30000)
  const errors=[];page.on('pageerror',e=>errors.push(e.message))
  await page.goto(session.url)
  const saved=()=>page.waitForFunction(()=>document.querySelector('#status').textContent==='保存済み')
  const add=async value=>{await page.locator('.tiptap p').last().click();await page.keyboard.press('End');await page.keyboard.insertText(value)}
  const auto=page.locator('#auto-save')
  await page.locator('.external-tab .tab-select').waitFor()
  assert.equal(await page.locator('.page-title').textContent(),'確認事項')
  assert.ok(!await auto.isChecked())
  await add('を確認')
  await page.locator('#new-tab').click()
  assert.ok(await auto.isChecked())
  await page.locator('.page-title').click();await page.keyboard.insertText('保管庫');await saved()
  assert.equal(await read(),initial)
  await page.locator('.external-tab .tab-select').click()
  assert.ok(!await auto.isChecked())
  await page.locator('.external-tab').hover();await page.locator('.external-tab .tab-close').click();await page.locator('.file-confirm [value=cancel]').click()
  assert.equal(await read(),initial)
  await page.keyboard.press('Control+s');await saved()
  assert.equal(await read(),initial.replace('未処理','未処理を確認'))
  const backup=path.join(session.root,'external-backups')
  assert.equal(await readFile(path.join(backup,(await readdir(backup))[0]),'utf8'),initial)
  await add('済み')
  await writeFile(filename,'競合を残す')
  await page.locator('#save').click()
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='保存できていません')
  assert.equal(await read(),'競合を残す')
  assert.match(await page.locator('#notice').innerText(),/外部で変更/)
  await page.locator('.external-tab').hover();await page.locator('.external-tab .tab-close').click();await page.locator('.file-confirm [value=discard]').click()
  await page.locator('.external-tab').waitFor({state:'detached'})
  assert.equal(await read(),'競合を残す')
  console.log('PASS: native queue, tab isolation, save/cancel/discard, conflict and original copy')
  const drop=async(name,source)=>page.evaluate(async([name,source])=>{
    // ブラウザ専用ファイル領域を外部ドロップ元の代替にする。OSの許可UIは操作しない。
    const handle=await (await navigator.storage.getDirectory()).getFileHandle(name,{create:true})
    const stream=await handle.createWritable();await stream.write(source);await stream.close()
    window.dropHandle=handle
    const dataTransfer=new DataTransfer()
    dataTransfer.items.add(await handle.getFile())
    const original=DataTransferItem.prototype.getAsFileSystemHandle
    DataTransferItem.prototype.getAsFileSystemHandle=async()=>handle
    document.querySelector('.tiptap').dispatchEvent(new DragEvent('drop',{dataTransfer,bubbles:true,cancelable:true}))
    DataTransferItem.prototype.getAsFileSystemHandle=original
  },[name,source])
  await drop('進捗.txt','今週')
  await page.locator('.external-tab').waitFor()
  const text=()=>page.evaluate(async()=>(await window.dropHandle.getFile()).text())
  assert.ok(!await auto.isChecked());await add('の予定')
  assert.equal(await text(),'今週')
  await page.locator('#save').click();await saved()
  assert.equal(await text(),'今週の予定')
  await auto.check();await add('です');await saved()
  assert.equal(await text(),'今週の予定です')
  await auto.uncheck();await add('。')
  await page.evaluate(()=>{window.print=()=>{window.wasPrinted=true}})
  await page.locator('#page-menu').click();await page.locator('#menu .menu-item').filter({hasText:'書き出す'}).click()
  await page.locator('#menu .menu-item').filter({hasText:'PDF'}).click()
  await page.waitForFunction(()=>window.wasPrinted)
  const pdf=await page.pdf({format:'A4'})
  assert.equal(pdf.subarray(0,5).toString(),'%PDF-')
  assert.equal(await text(),'今週の予定です')
  await page.locator('.external-tab').hover();await page.locator('.external-tab .tab-close').click();await page.locator('.file-confirm [value=save]').click()
  await page.locator('.external-tab').waitFor({state:'detached'})
  assert.equal(await text(),'今週の予定です。')
  assert.ok(await auto.isChecked())
  console.log('PASS: simulated drop, real origin-private handle write/verify, opt-in autosave and PDF print path')
  const html='<!doctype html>\r\n<title>集計</title><p>当月の出荷</p>'
  await drop('集計.html',html)
  await page.locator('.external-tab').waitFor()
  await page.locator('.code-content code').click()
  await page.keyboard.press('Control+End')
  await page.evaluate(()=>noteEditor.commands.insertContentAt(noteEditor.state.doc.firstChild.nodeSize+1,{type:'text',text:'<!-- 更新 -->'}))
  await page.locator('#save').click();await saved()
  assert.equal(await text(),'<!-- 更新 -->'+html)
  await page.locator('.external-tab').hover();await page.locator('.external-tab .tab-close').click()
  await page.locator('.external-tab').waitFor({state:'detached'})
  await page.locator('#open').click()
  await page.locator('#import-dialog input[type=file]').setInputFiles({name:'判断.mmd',mimeType:'text/plain',buffer:Buffer.from('flowchart TD\n A[受付] --> B[対応]')})
  await page.locator('.mermaid-preview svg').waitFor()
  await saved()
  console.log('PASS: HTML source round trip, native Mermaid file picker')
  assert.deepEqual(errors,[])
}catch(error){
  if(page){console.error(await page.locator('#notice').innerText(),await page.locator('#status').textContent());await page.screenshot({path:path.resolve('../output/external-failure.png')})}
  throw error
}finally{
  await browser?.close();child.stdin.end('\n');await once(child,'exit')
}
