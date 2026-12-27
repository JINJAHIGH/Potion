// 狭い画面で表示行数だけを変え、タブの選択・順序・復元に影響しないことを確認する。
import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import path from 'node:path'
import assert from 'node:assert/strict'

const child=spawn(process.env.POTION_PYTHON||'python',[path.resolve('../scripts/test_server.py')],{stdio:['pipe','pipe','inherit']})
const exited=once(child,'exit')
let browser
try{
  const [data]=await once(child.stdout,'data')
  browser=await chromium.launch({channel:'msedge',headless:true})
  const narrow={width:260,height:860}
  const page=await browser.newPage({viewport:narrow,reducedMotion:'reduce'})
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  try{await page.goto(JSON.parse(data).url)}catch{throw Error('試験画面を開けませんでした。')}
  const ready=()=>page.waitForFunction(()=>document.getElementById('status').textContent==='未入力')
  const rows=page.getByLabel('タブの最大行数',{exact:true}),dialog=page.getByRole('dialog')
  async function settings(){
    if(!await page.locator('#settings').isVisible())await page.locator('#sidebar-toggle').click()
    await page.locator('#settings').click()
    await page.getByRole('tab',{name:'外観',exact:true}).click()
  }
  async function finish(name){
    await dialog.getByRole('button',{name,exact:true}).click()
    await page.locator('.settings-dialog').waitFor({state:'detached'})
  }
  async function visible(heightRows,title){
    await page.waitForFunction(({heightRows,title})=>{
      const list=document.getElementById('tabs'),button=list.querySelector('[aria-selected=true]')
      if(button?.title!==title)return false
      const selected=button.parentElement
      const rows=new Map()
      for(const tab of list.querySelectorAll('.document-tab')){
        rows.set(tab.offsetTop,(rows.get(tab.offsetTop)||0)+1)
        if(Math.abs(tab.offsetWidth-selected.offsetWidth)>1)return false
      }
      return rows.size===heightRows&&Math.max(...rows.values())-Math.min(...rows.values())<=1&&
        list.clientHeight===heightRows*37-3&&list.scrollHeight===list.clientHeight&&
        selected.offsetLeft>=list.scrollLeft-1&&selected.offsetLeft+selected.offsetWidth<=list.scrollLeft+list.clientWidth+1
    },{heightRows,title})
  }
  const titles=Array.from({length:6},(_,i)=>'確認'+(i+1))
  for(const title of titles){
    if(title!==titles[0])await page.locator('#new-tab').click()
    await ready()
    await page.locator('.page-title').click()
    await page.keyboard.insertText(title)
    await page.keyboard.press('Control+s')
    await page.waitForFunction(()=>document.getElementById('status').textContent==='保存済み')
  }
  await visible(2,'確認6')
  const buttons=page.locator('.tab-select')
  assert.deepEqual(await buttons.allTextContents(),titles)
  const tips=await page.locator('.tab-close').evaluateAll(items=>items.map(item=>item.title.includes('Ctrl+W')))
  assert.deepEqual(tips,[false,false,false,false,false,true])
  await settings()
  assert.equal(await rows.inputValue(),'2')
  assert.deepEqual(await rows.locator('option').allTextContents(),['1行','2行','3行','4行','5行'])
  for(const count of [5,4,3,2,1]){
    await rows.selectOption(String(count))
    await visible(count,'確認6')
  }
  await finish('キャンセル')
  await visible(2,'確認6')
  await settings()
  await rows.selectOption('1')
  await finish('保存')
  await page.reload()
  await page.waitForFunction(()=>document.querySelectorAll('.tab-select').length===6)
  await visible(1,'確認6')
  assert.deepEqual(await buttons.allTextContents(),titles)
  await buttons.last().press('Home')
  await visible(1,'確認1')
  await buttons.first().press('End')
  await visible(1,'確認6')
  await page.setViewportSize({width:1320,height:860})
  await page.waitForFunction(()=>document.getElementById('tabs').scrollLeft===0)
  await visible(1,'確認6')
  await settings()
  assert.equal(await rows.inputValue(),'1')
  await dialog.getByRole('button',{name:'既定値'}).click()
  assert.equal(await rows.inputValue(),'2')
  await finish('保存')
  await settings()
  await dialog.locator('[name=verticalTabs]').selectOption('true')
  assert.ok(await rows.isDisabled())
  await dialog.locator('[name=compactTabs]').check()
  await finish('保存')
  const strip=page.locator('#tabs')
  await page.locator('.page-title').hover()
  await page.waitForFunction(()=>document.querySelector('#tabs[aria-orientation=vertical]')?.offsetWidth===48)
  await strip.hover()
  await page.waitForFunction(()=>document.querySelector('#tabs').offsetWidth>150)
  await buttons.last().press('ArrowUp')
  await page.waitForFunction(()=>document.querySelector('#tabs [aria-selected=true]').title==='確認5')
  await settings()
  await dialog.locator('[name=showTabs]').uncheck()
  await finish('保存')
  assert.ok(await strip.isHidden())
  assert.ok(await page.locator('#new-tab').isVisible())
  await page.locator('#tab-picker').selectOption({index:5})
  await page.waitForFunction(()=>document.querySelector('.page-title').textContent==='確認6')
  await settings()
  await dialog.getByRole('button',{name:'既定値'}).click()
  await finish('保存')
  assert.ok(await strip.isVisible())
  assert.equal(await strip.getAttribute('aria-orientation'),'horizontal')
  await page.setViewportSize(narrow)
  await visible(2,'確認6')
  assert.deepEqual(errors,[])
  console.log('PASS タブ最大1〜5行、縦型の折りたたみと選択、表示切替、復元、狭い画面での選択表示')
}finally{
  await browser?.close()
  child.stdin.end('\n')
  await exited
}
