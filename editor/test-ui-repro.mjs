import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import path from 'node:path'
import assert from 'node:assert/strict'
const root=path.resolve('..'),child=spawn(path.join(root,'.venv/Scripts/python.exe'),[path.join(root,'scripts/test_server.py')],{stdio:['pipe','pipe','inherit']})
let browser
try {
  const [data]=await once(child.stdout,'data'),session=JSON.parse(data)
  browser=await chromium.launch({channel:'msedge',headless:true});const page=await browser.newPage()
  await page.goto(session.url);await page.waitForFunction(()=>document.getElementById('status').textContent==='保存済み')
  await page.locator('#add-icon').click();await page.locator('.emoji-grid button').first().waitFor()
  const count=await page.locator('.emoji-grid button').count()
  console.log('Emoji buttons mounted:',count)
  const duplicate=await page.evaluate(()=>noteEditor.extensionManager.extensions.some(extension=>extension.name==='dropCursor'))
  console.log('Second editor drop-cursor enabled:',duplicate)
  assert.ok(count<=120,'一度に作る絵文字ボタンは120個以下')
  assert.equal(duplicate,false,'独自の移動線に重なる標準線を無効化')
}finally{if(browser)await browser.close();child.stdin.end('\n');await once(child,'exit')}
