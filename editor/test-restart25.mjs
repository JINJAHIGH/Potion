// 実際の定期確認を使い、通信失敗と保存失敗を独立に発生させる。
import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {readdir,readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import path from 'node:path'

const server=spawn(process.env.POTION_PYTHON||'python',[path.resolve('../scripts/test_server.py')],{stdio:['pipe','pipe','inherit']})
let browser
try{
  const [data]=await once(server.stdout,'data')
  browser=await chromium.launch({channel:'msedge',headless:true})
  const page=await browser.newPage({viewport:{width:1280,height:800}})
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await page.goto(JSON.parse(data).url)
  const status=text=>page.waitForFunction(text=>document.getElementById('status').textContent===text,text)
  await status('未入力')
  await page.evaluate(()=>{window.close=()=>{window.testClosed=true}})
  await page.locator('#auto-save').uncheck()
  await page.locator('.page-title').click()
  await page.keyboard.insertText('再起動の保存試験')
  await status('未保存の変更')

  // 保存できなければ再起動を中止し、編集と再試行を続けられる。
  await page.route('**/api/save',route=>route.fulfill({status:503,json:{error:'試験用の保存エラー'}}))
  await page.locator('#page-menu').click()
  await page.getByText('保存してPotionを再起動',{exact:true}).click()
  await status('保存できていません')
  await page.waitForFunction(()=>window.noteEditor.isEditable)
  const notice=await page.locator('#notice-text').textContent()
  assert.match(notice,/試験用の保存エラー/)
  assert.equal(await page.evaluate(()=>!!window.testClosed),false)

  let count=0,recovered=false
  const warning=page.locator('#connection-warning')
  await page.route('**/api/ping',route=>{
    count++
    if(count===3||recovered)return route.continue()
    return route.abort()
  })
  await warning.waitFor({state:'visible'})
  assert.equal(count,6,'失敗2回・成功・失敗3回で初めて警告')
  await page.setViewportSize({width:480,height:800})
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  await page.setViewportSize({width:1280,height:800})
  await page.route('**/api/restart',route=>route.abort())
  await page.locator('#restart').click()
  await page.locator('#restart-help').waitFor({state:'visible'})
  assert.match(await page.locator('#restart-help').textContent(),/未保存/)
  assert.equal(await page.evaluate(()=>!!window.testClosed),false)
  await page.getByRole('button',{name:'接続警告を閉じる'}).click()
  assert.equal(await warning.isVisible(),false)
  recovered=true
  await page.waitForResponse('**/api/ping')
  assert.equal(await page.locator('#notice-text').textContent(),notice)
  assert.equal(await page.locator('#retry').isVisible(),true)
  await page.getByRole('button',{name:'通知を閉じる'}).click()
  assert.equal(await page.locator('#notice').isVisible(),false)
  await status('保存できていません')
  console.log('PASS: transient failures, automatic recovery, independent save error, offline restart')

  await page.unroute('**/api/save')
  await page.unroute('**/api/restart')
  recovered=false
  await warning.waitFor({state:'visible'})
  recovered=true
  const ready=page.waitForResponse('**/api/exit-ready')
  await page.locator('#restart').click()
  assert.equal((await ready).status(),200)
  await page.waitForFunction(()=>window.testClosed)
  await status('再起動を待っています')
  await page.close()

  // 本体のプロセス起動は配布版で別途確認。ここでは同じ一時保管庫を開き直す。
  const next=once(server.stdout,'data')
  server.stdin.write('restart\n')
  const [session]=await next
  const {url,root}=JSON.parse(session)
  const restored=await browser.newPage()
  await restored.goto(url)
  await restored.waitForFunction(()=>document.querySelector('.page-title')?.textContent==='再起動の保存試験')
  console.log('PASS: restart cancellation, save on restart, restored document')

  // 更新時の再起動でも、別画面の未保存ページまで保存する。
  const second=await browser.newPage()
  await second.goto(url)
  await second.waitForFunction(()=>document.querySelector('.page-title')?.textContent==='再起動の保存試験')
  await second.locator('#new-tab').click()
  const windows=[restored,second]
  for(const [index,view] of windows.entries()){
    view.on('pageerror',error=>errors.push(error.message))
    await view.evaluate(()=>{window.close=()=>{window.testClosed=true}})
    await view.locator('#auto-save').uncheck()
    await view.locator('.tiptap p').last().click()
    await view.keyboard.insertText('同時保存'+index)
    await view.waitForFunction(()=>document.getElementById('status').textContent==='未保存の変更')
  }
  // 通知の有無は模擬し、再起動の要求から全画面の保存確認までは実際の処理を通す。
  let update=null
  for(const endpoint of ['settings','ping']){
    await restored.route('**/api/'+endpoint,async route=>{
      const response=await route.fetch(),json=await response.json()
      if(route.request().postDataJSON().action==='check-update'){
        update=update?null:'1.2.3'
        json.message=update?'新しいバージョン '+update+' が利用できます。':'既に最新の状態です'
      }
      await route.fulfill({response,json:{...json,update}})
    })
  }
  await restored.locator('#settings').click()
  await restored.getByRole('tab',{name:'Potion について',exact:true}).click()
  const restart=restored.locator('.update-restart')
  await restart.waitFor({state:'attached'})
  assert.equal(await restart.isVisible(),false)
  update='1.2.3'
  await restart.waitFor()
  await restored.locator('.update-check').click()
  await restart.waitFor({state:'hidden'})
  await restored.locator('.update-check').click()
  await restart.click()
  await restored.locator('.settings-hub').waitFor({state:'detached'})
  await Promise.all(windows.map(view=>view.waitForFunction(()=>window.testClosed)))
  const folder=path.join(root,'pages')
  const files=(await readdir(folder)).filter(name=>name.endsWith('.potion.json'))
  const saved=await Promise.all(files.map(name=>readFile(path.join(folder,name),'utf8')))
  for(const index of [0,1])assert.ok(saved.some(text=>text.includes('同時保存'+index)))
  assert.deepEqual(errors,[])
  console.log('PASS: update restart saves both windows with autosave disabled')
}finally{
  await browser?.close()
  server.stdin.end('\n')
  await once(server,'exit')
}
