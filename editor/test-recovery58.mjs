import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {writeFile,readFile,readdir} from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'

const server=spawn('python',['../scripts/test_server.py','--intro','--simulate-nas'],{stdio:['pipe','pipe','inherit']})
let browser
try{
  const {url,root}=JSON.parse((await once(server.stdout,'data'))[0])
  const folder=path.join(root,'recovery')
  const {activeTab:id}=JSON.parse(await readFile(path.join(root,'preferences.json'),'utf8')).values
  const file=path.join(root,'pages',id+'.potion.json')
  const text=(type,text)=>({type,content:[{type:'text',text}]})
  for(const name of ['a','b','c']){
    const document={type:'doc',content:[text('pageTitle','候補'+name),text('paragraph','保護本文')]}
    await writeFile(path.join(folder,name.repeat(32)+'.json'),JSON.stringify({id,document,assets:{},revision:null}))
  }
  browser=await chromium.launch({channel:'msedge',headless:true})
  const page=await browser.newPage({reducedMotion:'reduce'})
  page.setDefaultTimeout(10000)
  const errors=[]
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
  const loc=s=>page.locator(s)
  const key=k=>page.keyboard.press(k)
  const rows=loc('#recovery button')
  await page.goto(url)
  await rows.first().waitFor()
  assert.equal(await rows.count(),3)
  await rows.filter({hasText:'候補a'}).click()
  await loc('#recovery-bar').waitFor()
  assert.equal(await rows.count(),3)
  assert.equal(await page.evaluate(()=>noteEditor.isEditable),false)
  assert.ok(!(await readFile(file,'utf8')).includes('保護本文'))
  await key('Control+s')
  await loc('#recovery-bar').waitFor({state:'hidden'})
  await page.waitForFunction(()=>noteEditor.isEditable&&noteEditor.state.doc.firstChild.textContent==='候補a')
  assert.ok((await readFile(file,'utf8')).includes('保護本文'))
  assert.equal(await rows.count(),2)
  const menu=loc('#shared-menu')
  await rows.first().click({button:'right'})
  assert.deepEqual(await menu.locator('button').allTextContents(),['新しいタブで開く','復元','削除','全て削除'])
  await menu.locator('[data-action=new-tab]').click()
  await loc('#discard-copy').click()
  await loc('#recovery-bar').waitFor({state:'hidden'})
  assert.equal(await rows.count(),1)
  for(const accept of [false,true]){
    await rows.first().click({button:'right'})
    page.once('dialog',dialog=>accept?dialog.accept():dialog.dismiss())
    await menu.locator('[data-action=delete-all]').click()
  }
  await loc('#recovery-label').waitFor({state:'hidden'})
  assert.deepEqual(await readdir(folder),[])
  await loc('#recent-label').click({button:'right'})
  await menu.locator('[data-action=hide]').click()
  await loc('#recent-label').waitFor({state:'hidden'})
  await page.waitForTimeout(650)
  await page.reload()
  await page.waitForFunction(()=>document.querySelector('#status')?.textContent==='保存済み')
  assert.ok(await loc('#recent-label').isHidden())
  assert.equal(await loc('.page-title').innerText(),'候補a')
  await loc('#settings').click()
  const hub=loc('.settings-hub')
  await hub.getByRole('tab',{name:'外観',exact:true}).click()
  const hidden=hub.locator('[name=hideRecent]')
  assert.ok(await hidden.isChecked())
  await hidden.click({force:true})
  await hub.getByRole('button',{name:'保存',exact:true}).click()
  await loc('#recent-label').waitFor()
  assert.deepEqual(errors,[])
  console.log('PASS 保護コピーの閲覧・上書き・削除・全削除と履歴の非表示')
}finally{
  await browser?.close()
  server.stdin.end()
  await once(server,'exit')
}
