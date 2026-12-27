import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'
import path from 'node:path'
const child=spawn('python',[path.resolve('../scripts/test_server.py')],{stdio:['pipe','pipe','inherit']})
let browser
try{
 const [data]=await once(child.stdout,'data'),session=JSON.parse(data.toString())
 browser=await chromium.launch({channel:'msedge',headless:true})
 const page=await browser.newPage();page.setDefaultTimeout(30000)
 await page.goto(session.url);await page.waitForFunction(()=>document.querySelector('#status').textContent==='未入力')
 const ids=await page.evaluate(async()=>{
  const api=async(name,data={})=>{const r=await fetch('/api/'+name,{method:'POST',headers:{'X-Potion-Token':sessionStorage.getItem('potion-token'),'Content-Type':'application/json'},body:JSON.stringify({...data,client:'fixture21'})});if(!r.ok)throw Error('fixture failed');return r.json()}
  const doc=title=>({type:'doc',content:[{type:'pageTitle',content:[{type:'text',text:title}]},{type:'paragraph'}]})
  const plain=await api('create',{document:doc('通常ページ')}),secret=await api('create',{document:doc('秘密ページ')})
  await api('protect',{id:secret.id,revision:secret.revision,password:'test-password21'})
  await api('preferences',{patch:{tabs:[secret.id,plain.id],activeTab:secret.id,restoreTabs:true}})
  return {plain:plain.id,secret:secret.id}
 })
 await page.reload();await page.waitForFunction(()=>document.querySelector('.page-title')?.textContent==='通常ページ')
 await page.waitForTimeout(1500);assert.equal(await page.locator('.password-dialog').count(),0)
 assert.equal(await page.locator('#tab-'+ids.secret).count(),0)
 const row=page.locator('#pages .tree-row[data-id="'+ids.secret+'"]');await row.waitFor();await row.click({button:'right'})
 await page.locator('#sidebar-menu').getByRole('button',{name:'保護を解除',exact:true}).click()
 await page.locator('.password-dialog input').fill('test-password21');await page.locator('.password-dialog').getByRole('button',{name:'開く',exact:true}).click()
 await page.waitForFunction(()=>document.querySelector('.page-title')?.textContent==='秘密ページ')
 await page.locator('#page-favorite').click()
 const favorite=page.locator('#favorites button[data-id="'+ids.secret+'"]')
 await favorite.waitFor()
 await page.keyboard.press('Control+w')
 await page.waitForFunction(()=>document.querySelector('.page-title')?.textContent==='通常ページ')
 assert.equal(await favorite.textContent(),'保護されたページ')
 assert.equal(await favorite.getAttribute('title'),'保護されたページ')
 assert.ok(!(await page.locator('#sidebar').textContent()).includes('秘密ページ'))
 await favorite.click()
 await page.locator('.password-dialog input').fill('test-password21')
 await page.locator('.password-dialog').getByRole('button',{name:'開く',exact:true}).click()
 await page.waitForFunction(()=>document.querySelector('.page-title')?.textContent==='秘密ページ')
 // セッションで一度開いていても、再起動時には保護ページを開かない。
 await page.waitForTimeout(700);await page.reload();await page.waitForFunction(()=>document.querySelector('.page-title')?.textContent==='通常ページ')
 assert.equal(await page.locator('.password-dialog').count(),0)
 await row.click({button:'right'});await page.locator('#sidebar-menu').getByRole('button',{name:'保護を削除',exact:true}).click()
 page.once('dialog',d=>d.accept())
 await page.locator('.password-dialog input').fill('test-password21');await page.locator('.password-dialog').getByRole('button',{name:'開く',exact:true}).click()
 await page.waitForFunction(()=>document.querySelector('#notice-text').textContent.includes('保護を削除しました'))
 await page.reload();await page.waitForFunction(()=>document.querySelector('.page-title')?.textContent==='秘密ページ');assert.equal(await page.locator('.password-dialog').count(),0)
 // 保護メニューから再保護し、保護ページだけを自動復元する場合も入力を求めない。
 await row.click({button:'right'});await page.locator('#sidebar-menu').getByRole('button',{name:'パスワードで保護',exact:true}).click()
 const inputs=page.locator('.password-dialog input');await inputs.nth(0).fill('test-password21');await inputs.nth(1).fill('test-password21');await page.locator('.password-dialog').getByRole('button',{name:'保護する',exact:true}).click()
 await page.waitForFunction(()=>document.querySelector('#notice-text').textContent.includes('パスワードで保護しました'))
 await page.route('**/api/list',async route=>{const response=await route.fetch(),body=await response.json();body.pages=body.pages.filter(p=>p.id===ids.secret);await route.fulfill({response,json:body})})
 await page.reload();await page.waitForFunction(()=>document.querySelector('#status').textContent==='未入力');assert.equal(await page.locator('.password-dialog').count(),0)
 console.log('PASS protected startup skip, explicit unlock, remove protection, protect and protected-only startup')
}finally{await browser?.close();child.stdin.end('\n');await once(child,'exit')}
