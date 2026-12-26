// 一時保管庫で、外部履歴からの復帰、再起動、折りたたみ時の位置を確認する。
import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {readFile,writeFile,unlink} from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'

const server=spawn(process.env.POTION_PYTHON||'python',[path.resolve('../scripts/test_server.py'),'--external'],{stdio:['pipe','pipe','inherit']})
let browser,page
try{
  const [data]=await once(server.stdout,'data')
  const {root,url}=JSON.parse(data)
  const file=path.join(root,'引継ぎ.md'),errors=[]
  browser=await chromium.launch({channel:'msedge',headless:true})
  const open=async url=>{
    page=await browser.newPage({viewport:{width:1280,height:800},reducedMotion:'reduce'})
    page.on('pageerror',e=>errors.push(e.message))
    await page.goto(url)
  }
  await open(url)
  const recent=name=>page.locator('#recent-pages button').filter({hasText:name})
  const native=()=>recent('引継ぎ.md')
  const active=title=>page.waitForFunction(value=>document.querySelector('.page-title')?.textContent===value,title)
  const saved=()=>page.waitForFunction(()=>document.getElementById('status').textContent==='保存済み')
  const close=async()=>{
    await page.locator('.external-tab').hover()
    await page.locator('.external-tab .tab-close').click()
    await page.locator('.external-tab').waitFor({state:'detached'})
  }
  await native().waitFor()
  await active('確認事項')
  const positions=()=>page.evaluate(()=>['settings','theme'].map(id=>{
    const r=document.getElementById(id).getBoundingClientRect()
    return [r.y,r.bottom,innerHeight]
  }))
  for(const height of [800,420]){
    await page.setViewportSize({width:1280,height})
    const before=await positions()
    assert.ok(height-before[1][1]>=0&&height-before[1][1]<=25)
    for(const id of ['pages-label','recent-label','pages-label','recent-label']){
      await page.locator('#'+id).click()
      assert.deepEqual(await positions(),before)
      if(height===800&&id==='pages-label'&&!await page.locator('#pages').isVisible()){
        await page.locator('#sidebar').screenshot({path:'../build/sidebar27.png'})
      }
    }
  }
  console.log('PASS: footer pinned at heights 800 and 420')
  await page.setViewportSize({width:1280,height:800})
  await page.locator('.tiptap p').last().click()
  await page.keyboard.press('End')
  await page.keyboard.insertText('を保持')
  await page.locator('#new-tab').click()
  await page.locator('.page-title').click()
  await page.keyboard.insertText('保管庫のページ')
  await saved()
  await native().click()
  await active('確認事項')
  assert.match(await page.locator('.tiptap').innerText(),/を保持/)
  assert.equal(await page.locator('.external-tab').count(),1)
  assert.equal(await page.locator('#recent-pages button').first().textContent(),'引継ぎ.md')
  await page.locator('#save').click()
  await saved()
  await close()
  await native().click()
  await active('確認事項')
  assert.equal(await native().count(),1)
  assert.equal(await page.locator('#auto-save').isChecked(),false)
  await page.waitForFunction(()=>document.getElementById('status').textContent==='保存済み')
  await page.evaluate(()=>{window.close=()=>{window.closedForTest=true};dispatchEvent(new CustomEvent('potion-action',{detail:'exit'}))})
  await page.waitForFunction(()=>window.closedForTest)
  const prefs=await readFile(path.join(root,'preferences.json'),'utf8')
  assert.equal(prefs.includes('引継ぎ.md'),false)
  assert.ok(JSON.parse(prefs).values.recentPages.some(id=>id.startsWith('file:')))
  await page.close()
  const next=once(server.stdout,'data')
  server.stdin.write('restart\n')
  const [restarted]=await next
  await writeFile(file,'# 更新後\n\n最新の内容')
  await open(JSON.parse(restarted).url)
  await active('保管庫のページ')
  assert.equal(await page.locator('.external-tab').count(),0)
  await native().click()
  await active('更新後')
  assert.match(await page.locator('.tiptap').innerText(),/最新の内容/)
  await close()
  await unlink(file)
  await native().click()
  await page.waitForFunction(()=>document.getElementById('notice-text').textContent.includes('元のファイルを確認できません'))
  assert.equal(await page.locator('.page-title').textContent(),'保管庫のページ')
  assert.equal(await page.locator('.external-tab').count(),0)
  console.log('PASS: activation without losing edits, close/reopen, restart, latest revision, missing file')
  await page.evaluate(async()=>{
    const handle=await (await navigator.storage.getDirectory()).getFileHandle('進捗.txt',{create:true})
    const writer=await handle.createWritable()
    await writer.write('テスト本文');await writer.close()
    const dataTransfer=new DataTransfer()
    dataTransfer.items.add(await handle.getFile())
    const original=DataTransferItem.prototype.getAsFileSystemHandle
    DataTransferItem.prototype.getAsFileSystemHandle=async()=>handle
    document.querySelector('.tiptap').dispatchEvent(new DragEvent('drop',{dataTransfer,bubbles:true,cancelable:true}))
    DataTransferItem.prototype.getAsFileSystemHandle=original
  })
  await active('進捗')
  await close()
  await recent('進捗.txt').click()
  await active('進捗')
  assert.equal(await recent('進捗.txt').count(),1)
  assert.match(await page.locator('.tiptap').innerText(),/テスト本文/)
  assert.deepEqual(errors,[])
  console.log('PASS: dropped file handle reused')
}catch(error){
  if(page&&!page.isClosed())await page.screenshot({path:'../build/recent27-failure.png'})
  throw error
}finally{
  await browser?.close()
  server.stdin.end('\n')
  await once(server,'exit')
}
