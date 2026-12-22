import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import path from 'node:path'
import assert from 'node:assert/strict'
const root=path.resolve('..'),child=spawn(process.env.POTION_PYTHON||'python',[path.join(root,'scripts/test_server.py')],{stdio:['pipe','pipe','inherit']})
let browser,page,release
try{
  const [data]=await once(child.stdout,'data'),session=JSON.parse(data.toString())
  browser=await chromium.launch({channel:'msedge',headless:true});page=await browser.newPage({reducedMotion:'reduce'})
  const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(session.url)
  await page.waitForFunction(()=>document.getElementById('status').textContent==='保存済み')
  const api=(name,data={})=>page.evaluate(async({name,data})=>(await fetch('/api/'+name,{method:'POST',headers:{'Content-Type':'application/json','X-Potion-Token':sessionStorage.getItem('potion-token')},body:JSON.stringify({...data,client:'startup-test'})})).json(),{name,data})
  const original=(await api('list')).pages[0].id
  const second=await api('create',{document:{type:'doc',content:[{type:'pageTitle',content:[{type:'text',text:'優先ページ'}]},{type:'paragraph',content:[{type:'text',text:'クリックして優先読込み'}]}]},assets:{}})
  await api('preferences',{patch:{tabs:[original,second.id],activeTab:original}})
  const gate=new Promise(resolve=>release=resolve);let markRequested;const requested=new Promise(resolve=>markRequested=resolve)
  await page.route('**/api/read',async route=>{if(route.request().postDataJSON().id===original){markRequested();await gate}await route.continue()})
  await page.reload();await page.locator(`#pages .page-row[data-id="${second.id}"]`).waitFor();await requested
  await page.locator(`#pages .page-row[data-id="${second.id}"]`).click()
  await page.waitForFunction(()=>document.getElementById('editor').textContent.includes('クリックして優先読込み'),null,{timeout:5000})
  release();await page.waitForFunction(()=>document.querySelectorAll('.document-tab').length===2)
  assert.equal(await page.locator('.tab-select[aria-selected="true"]').getAttribute('id'),'tab-'+second.id)
  assert.deepEqual(errors,[]);console.log('PASS filename list and selected-page priority while initial read is delayed; stale response does not switch page')
}finally{release?.();if(browser)await browser.close();child.stdin.end('\n');await once(child,'exit')}
