// ページの共有先とお気に入りの保存先を一時保管庫に限定する。
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import path from 'node:path'
import {chromium} from 'playwright'

const server=spawn(process.env.POTION_PYTHON||'python',[path.resolve('../scripts/test_server.py'),'--shared','--simulate-nas'],
  {stdio:['pipe','pipe','inherit']})
const done=once(server,'exit')
let browser
try{
  const [data]=await once(server.stdout,'data')
  const {user1,user2}=JSON.parse(data)
  browser=await chromium.launch({channel:'msedge',headless:true})
  const errors=[]
  async function open(url,context){
    context??=await browser.newContext({viewport:{width:1220,height:810},reducedMotion:'reduce'})
    const page=await context.newPage()
    page.on('pageerror',e=>errors.push(e.message))
    await page.addInitScript(()=>{
      // 試験用リンクを実際のクリップボードへ書き込まない。
      navigator.clipboard.writeText=async text=>{window.copied=text}
    })
    try{await page.goto(url)}catch{throw Error('試験サーバーに接続できませんでした。')}
    return page
  }
  const page=await open(user1)
  const status=value=>page.waitForFunction(s=>document.getElementById('status').textContent===s,value)
  const title=page.locator('#editor .page-title'),favorite=page.locator('#page-favorite')
  const personal=page.locator('#favorites .page-row:not([data-id^="shared:"])')
  const team=page.locator('#favorites .page-row[data-id^="shared:"]')
  await status('未入力')
  assert.ok(await page.locator('#favorites-label').isHidden())
  assert.deepEqual(await page.locator('.page-actions button').evaluateAll(btns=>btns.slice(-4).map(b=>b.id)),
    ['page-share','page-link','page-favorite','page-menu'])
  await title.click()
  await page.keyboard.insertText('定例の予定')
  await favorite.click()
  await personal.waitFor()
  assert.ok(await page.locator('#favorites-label').isVisible())
  await status('保存済み')
  assert.equal(await favorite.getAttribute('aria-pressed'),'true')
  await title.click()
  await page.keyboard.press('End')
  await page.keyboard.insertText('一覧')
  await status('保存済み')
  assert.equal(await personal.textContent(),'定例の予定一覧')
  const peer=await open(user1,page.context())
  await peer.locator('#favorites .page-row').waitFor()
  await page.locator('#favorites-label').click()
  await personal.waitFor({state:'hidden'})
  await page.locator('#favorites-label').click()
  await personal.waitFor()
  await page.locator('#new-page-menu').click()
  await page.locator('#shared-menu [data-action=create]').click()
  const form=page.locator('.shared-dialog[open]')
  await form.locator('input[name=name]').fill('会議チーム')
  await form.locator('[type=submit]').click()
  await form.waitFor({state:'hidden'})
  await page.locator('#page-link').click()
  await form.locator('button[type=submit]:enabled').click()
  await page.locator('#shared-bar').waitFor()
  await page.waitForFunction(()=>window.copied?.startsWith('potion://open/'))
  const link=await page.evaluate(()=>window.copied)
  assert.match(link,/^potion:\/\/open\/POT-[a-f0-9]{32}-[a-f0-9]{32}$/)
  assert.equal(await favorite.getAttribute('aria-pressed'),'false')
  await favorite.click()
  await team.waitFor()
  await peer.waitForFunction(()=>document.querySelectorAll('#favorites .page-row').length===2)
  await peer.close()
  await page.evaluate(()=>{window.copied=''})
  await page.locator('#page-link').click()
  assert.equal(await page.evaluate(()=>window.copied),link)
  await page.locator('#page-share').click()
  await page.locator('#shared-menu [data-action=permissions]').waitFor()
  await page.keyboard.press('Escape')
  await personal.click()
  await page.locator('#shared-bar').waitFor({state:'hidden'})
  assert.equal(await title.textContent(),'定例の予定一覧')
  await page.reload()
  await status('保存済み')
  await team.getByText('定例の予定一覧').waitFor()
  await team.click()
  await page.locator('#shared-bar').waitFor()
  assert.equal(await favorite.getAttribute('aria-pressed'),'true')
  await favorite.click()
  await team.waitFor({state:'detached'})
  await personal.hover()
  await page.locator('#favorites .favorite-remove').click()
  await personal.waitFor({state:'detached'})
  assert.ok(await page.locator('#favorites-label').isHidden())
  console.log('PASS 個人と共有のお気に入り、画面間の同期、再読込、名称変更、解除、共有リンクと権限メニュー')
  const member=await open(user2)
  await member.locator('#new-page-menu:enabled').waitFor()
  await member.waitForFunction(()=>document.getElementById('status').textContent==='未入力')
  await member.locator('#new-page-menu').click()
  await member.locator('#shared-menu [data-action=join]').click()
  await member.locator('.shared-dialog input').fill(link)
  await member.locator('.shared-dialog [type=submit]').click()
  await member.locator('#shared-bar').waitFor()
  assert.equal(await member.locator('#editor .tiptap').getAttribute('contenteditable'),'false')
  await member.locator('#page-share').click()
  await member.locator('#shared-menu [data-action=link]').waitFor()
  assert.equal(await member.locator('#shared-menu [data-action=permissions]').count(),0)
  assert.equal(await member.locator('#favorites .page-row').count(),0)
  assert.deepEqual(errors,[])
  console.log('PASS 共有先の閲覧権限、お気に入りの利用者間分離')
}finally{
  await browser?.close()
  server.stdin.end('\n')
  await done
}
