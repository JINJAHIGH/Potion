// 多数のタブを狭い画面で開いたまま、右クリックの対象と表示中の本文を区別する。
import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import path from 'node:path'
import assert from 'node:assert/strict'

const server=spawn(process.env.POTION_PYTHON||'python',[path.resolve('../scripts/test_server.py')],{stdio:['pipe','pipe','inherit']})
const exited=once(server,'exit')
let browser
try{
  const [data]=await once(server.stdout,'data')
  browser=await chromium.launch({channel:'msedge',headless:true})
  const page=await browser.newPage({viewport:{width:420,height:740},reducedMotion:'reduce'})
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  try{await page.goto(JSON.parse(data).url)}catch{throw Error('試験画面を開けませんでした。')}
  const tabs=page.locator('#tabs .document-tab'),buttons=tabs.locator('.tab-select')
  const names=()=>buttons.allTextContents()
  const current=()=>page.locator('#editor .page-title').textContent()
  const menu=page.locator('#tab-window-menu')
  const entry=name=>menu.getByRole('menuitem',{name,exact:true})
  async function show(i){
    await tabs.nth(i).click({button:'right'})
    await menu.waitFor()
  }
  const order=Array.from({length:13},(_,i)=>'議題'+(i+1))
  for(const name of order){
    if(name!==order[0])await page.locator('#new-tab').click()
    await page.waitForFunction(()=>document.getElementById('status').textContent==='未入力')
    await page.locator('#editor .page-title').click()
    await page.keyboard.insertText(name)
    await page.keyboard.press('Control+s')
    await page.waitForFunction(()=>document.getElementById('status').textContent==='保存済み')
  }
  async function visible(horizontal){
    await page.waitForFunction(horizontal=>{
      const list=document.getElementById('tabs'),selected=list.querySelector('[aria-selected=true]').parentElement
      const rows=new Map()
      for(const item of list.querySelectorAll('.document-tab')){
        if(Math.abs(item.offsetWidth-selected.offsetWidth)>1)return false
        rows.set(item.offsetTop,1+(rows.get(item.offsetTop)||0))
      }
      return [...rows.values()].join()==='7,6'&&list.scrollHeight===list.clientHeight&&
        (list.scrollWidth>list.clientWidth)===horizontal&&
        selected.offsetLeft>=list.scrollLeft-1&&selected.offsetLeft+selected.offsetWidth<=list.scrollLeft+list.clientWidth+1
    },horizontal)
  }
  await visible(true)
  await buttons.last().press('Home');await visible(true)
  await buttons.first().press('End');await visible(true)
  await page.setViewportSize({width:1260,height:760});await visible(false)
  console.log('PASS 13枚を7枚と6枚に分け、同幅のまま横に拡張、選択タブに追従')
  await show(0)
  assert.ok(await entry('左へ移動').isDisabled())
  assert.ok(await entry('重複を整理').isDisabled())
  await entry('右へ移動').click()
  assert.deepEqual(await names(),[order[1],order[0],...order.slice(2)])
  assert.equal(await current(),order[12])
  await show(1)
  await entry('左へ移動').click()
  assert.deepEqual(await names(),order)
  await show(12)
  assert.ok(await entry('右側のタブを閉じる').isDisabled())
  await page.keyboard.press('Escape')
  await menu.waitFor({state:'detached'})
  await show(3)
  await entry('右側のタブを閉じる').click()
  await page.waitForFunction(()=>document.querySelectorAll('.document-tab').length===4)
  assert.deepEqual(await names(),order.slice(0,4))
  await show(1)
  await entry('タブを閉じる').click()
  await page.waitForFunction(()=>document.querySelectorAll('.document-tab').length===3)
  assert.deepEqual(await names(),[order[0],order[2],order[3]])
  await show(1)
  await entry('他のタブを閉じる').click()
  await page.waitForFunction(()=>document.querySelectorAll('.document-tab').length===1)
  assert.deepEqual(await names(),[order[2]])
  assert.equal(await current(),order[2])
  await show(0)
  assert.ok(await entry('他のタブを閉じる').isDisabled())
  await page.keyboard.press('Escape')
  // 右端の未保存タブで書込みに失敗したら、その左のページも残す。
  await page.locator('#auto-save').uncheck()
  for(const name of ['閉じないページ','保存失敗の試験']){
    await page.locator('#new-tab').click()
    await page.waitForFunction(()=>document.getElementById('status').textContent==='未入力')
    await page.locator('#editor .page-title').click()
    await page.keyboard.insertText(name)
  }
  await page.route('**/api/save',route=>route.fulfill({status:500,json:{error:'試験用の保存失敗'}}),{times:1})
  await show(0)
  await entry('他のタブを閉じる').click()
  await page.locator('#notice-text').getByText(/閉じたページを保存できなかった/).waitFor()
  assert.deepEqual(await names(),[order[2],'閉じないページ','保存失敗の試験'])
  assert.equal(await current(),'保存失敗の試験')
  await show(0)
  await entry('他のタブを閉じる').click()
  await page.waitForFunction(()=>document.querySelectorAll('.document-tab').length===1)
  await page.locator('#pages').getByText('保存失敗の試験',{exact:true}).click()
  await page.waitForFunction(()=>document.getElementById('status').textContent==='保存済み')
  assert.equal(await current(),'保存失敗の試験')
  console.log('PASS 一括操作の保存失敗と中断、再試行後の再読込')
  assert.deepEqual(errors,[])
  console.log('PASS 左右へ移動、右側・指定・他のタブを閉じる操作と無効状態')
}finally{
  await browser?.close()
  server.stdin.end('\n')
  await exited
}
