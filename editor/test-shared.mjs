// 2人分の隔離Edgeと一時保管庫で確認する。実NAS・実IMEは対象外。
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import path from 'node:path'
import {chromium} from 'playwright'

const args=[path.resolve('../scripts/test_server.py'),'--shared']
if(process.argv.includes('--simulate-nas')){
  args.push('--simulate-nas')
  console.log('一時フォルダを共有先と判定する模擬試験')
}
const server=spawn(process.env.POTION_PYTHON||'python',args,{stdio:['pipe','pipe','inherit']})
const exited=once(server,'exit')
const errors=[]
let browser

async function open(url){
  const page=await browser.newPage({reducedMotion:'reduce'})
  page.on('pageerror',error=>errors.push(error.message))
  // 接続に失敗した場合も起動URLを出力しない。
  try{await page.goto(url)}catch{throw Error('試験サーバーに接続できませんでした。')}
  await status(page,'未入力')
  return page
}
const status=(page,text)=>page.waitForFunction(value=>document.getElementById('status').textContent===value,text)
const item=(page,action)=>page.locator('#shared-menu [data-action="'+action+'"]')
const form=page=>page.locator('dialog.shared-dialog[open]')
const submit=page=>form(page).locator('button[type=submit]').click()
async function createOrJoin(page,action,value){
  await page.locator('#new-page-menu').click()
  await item(page,action).click()
  await form(page).locator('input').fill(value)
  await submit(page)
}
async function sharedAction(page,action,kind='workspace',id=null){
  const row=page.locator('#shared-pages [data-kind="'+kind+'"]'+(id?'[data-id="'+id+'"]':''))
  await row.hover()
  await row.locator('.shared-more').click()
  await item(page,action).click()
}
async function responseTo(page,action,trigger){
  const [response]=await Promise.all([
    page.waitForResponse(r=>r.url().endsWith('/api/shared')&&r.request().postDataJSON().action===action),
    trigger()
  ])
  return response
}
async function mode(page,editable){
  await page.locator('#shared-bar').waitFor()
  await page.locator('#editor .tiptap[contenteditable="'+editable+'"]').waitFor()
  // 編集終了時は保存中に先に入力が止まる。ロック解除の応答まで待つ。
  await page.locator(editable?'#shared-edit:enabled':'#shared-refresh:enabled').waitFor()
}
async function append(page,text){
  await page.locator('#editor .tiptap p').last().click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(text)
}
async function closeCurrent(page){
  const tab=page.locator('.document-tab:has(.tab-select[aria-selected=true])')
  await tab.hover()
  await tab.locator('.tab-close').click()
}
async function roleForMember(owner,role,id){
  if(id)await sharedAction(owner,'permissions','page',id)
  else await sharedAction(owner,'members')
  await form(owner).locator('[name=login]').fill('user2')
  await form(owner).locator('[name=role]').selectOption(role)
  assert.ok((await responseTo(owner,'member',()=>submit(owner))).ok())
  await form(owner).waitFor({state:'hidden'})
}

async function historyAndPermissions(owner,member,id){
  const row=page=>page.locator('#shared-pages [data-kind=page][data-id="'+id+'"]')
  await closeCurrent(member)
  await member.locator('#shared-bar').waitFor({state:'hidden'})
  await row(owner).locator('.page-row').click()
  await mode(owner,false)
  await owner.locator('#shared-edit').click()
  await mode(owner,true)
  await owner.locator('#editor .page-title').click()
  await owner.keyboard.press('End')
  await owner.keyboard.insertText('・更新版')
  await status(owner,'保存済み')
  await row(owner).getByText('引継ぎ事項・更新版').waitFor()
  await owner.locator('#shared-edit').click()
  await mode(owner,false)
  await sharedAction(member,'refresh')
  await row(member).getByText('引継ぎ事項・更新版').waitFor()
  await row(member).locator('.shared-unread').waitFor()
  await row(member).locator('.page-row').click()
  await mode(member,false)
  await row(member).locator('.shared-unread').waitFor({state:'hidden'})
  console.log('PASS: 共有タイトルの自動保存・別の利用者での未読表示と既読化')

  await owner.locator('#shared-edit').click()
  await mode(owner,true)
  await owner.locator('#shared-history').click()
  await owner.locator('#history-dialog .history-version[aria-current=true]').waitFor()
  await owner.locator('#history-preview').getByText(/同時に編集/).waitFor()
  owner.once('dialog',dialog=>dialog.accept())
  const restored=await responseTo(owner,'restore-version',()=>owner.locator('#history-restore').click())
  assert.ok(restored.ok())
  await owner.locator('#history-dialog').waitFor({state:'hidden'})
  await mode(owner,true)
  assert.equal(await owner.locator('#editor .page-title').textContent(),'引継ぎ事項')
  await owner.locator('#shared-edit').click()
  await mode(owner,false)
  await member.locator('#shared-refresh').click()
  await member.locator('#editor').getByText('引継ぎ事項',{exact:true}).waitFor()
  console.log('PASS: 過去の版のプレビュー・編集中の復元・終了と他画面の更新')

  await roleForMember(owner,'viewer',id)
  await member.locator('#shared-refresh').click()
  await member.locator('#shared-edit').waitFor({state:'hidden'})
  await roleForMember(owner,'inherit',id)
  await member.locator('#shared-refresh').click()
  await member.locator('#shared-edit:enabled').waitFor()
  await closeCurrent(member)
  const favorite=owner.locator('#favorites .page-row[data-id$=":'+id+'"]')
  await owner.locator('#page-favorite').click()
  await favorite.waitFor()
  await closeCurrent(owner)
  await sharedAction(owner,'delete','page',id)
  assert.ok((await responseTo(owner,'delete',()=>submit(owner))).ok())
  await row(owner).waitFor({state:'detached'})
  await favorite.waitFor({state:'detached'})
  await sharedAction(owner,'trash')
  await form(owner).locator('[name=id]').selectOption(id)
  assert.ok((await responseTo(owner,'restore-trash',()=>submit(owner))).ok())
  await favorite.waitFor()
  await row(owner).locator('.page-row').click()
  await mode(owner,false)
  await owner.locator('#editor').getByText(/閉じる直前同時に編集/).waitFor()
  console.log('PASS: ページ権限の上書きと継承・ゴミ箱への移動と復元・お気に入りへの再表示')
}

try{
  const startup=await Promise.race([once(server.stdout,'data'),exited.then(()=>null)])
  if(!startup)throw Error('共有試験サーバーが起動しませんでした。')
  const {user1,user2}=JSON.parse(startup[0])
  browser=await chromium.launch({channel:'msedge',headless:true})
  const [owner,member]=await Promise.all([open(user1),open(user2)])
  const split=owner.locator('#new-page-menu')
  assert.deepEqual(await owner.locator('.sidebar-scroll .section-label').allTextContents(),
    ['お気に入り','最近開いたページ','ページ','共有ページ'])
  await split.waitFor()
  assert.ok(await owner.locator('#favorites-label').isHidden())
  assert.ok(await owner.locator('.shared-heading').isHidden())
  await owner.locator('#sidebar-pin').click()
  await owner.locator('#sidebar-pin').waitFor({state:'hidden'})
  assert.ok(await split.isVisible())
  await owner.locator('#sidebar-toggle').click()
  await split.click()
  owner.once('dialog',d=>d.accept('個人資料'))
  await item(owner,'private-folder').click()
  await owner.locator('#pages').getByText('個人資料').waitFor()
  await split.click()
  await item(owner,'new-page').click()
  await owner.locator('#editor .page-title').click()
  await owner.keyboard.insertText('個人の原稿')
  await status(owner,'保存済み')
  console.log('PASS: 共有ページの位置・折りたたみ・個人フォルダ作成・個人ページの保存')

  await createOrJoin(owner,'create','営業チーム')
  await sharedAction(owner,'folder')
  await form(owner).locator('input').fill('社内資料')
  await submit(owner)
  await sharedAction(owner,'create-page','folder')
  await form(owner).locator('input').fill('引継ぎ事項')
  const created=await responseTo(owner,'create-page',()=>submit(owner))
  assert.ok(created.ok())
  const {target,nodes}=await created.json()
  const {code}=nodes.find(node=>node.id===target)
  await mode(owner,false)
  await createOrJoin(member,'join',code)
  await mode(member,false)
  await member.locator('#shared-pages').getByText('社内資料').waitFor()
  await member.locator('#editor').getByText('引継ぎ事項').waitFor()
  assert.equal(await member.locator('#shared-edit:visible:enabled').count(),0)
  await member.locator('#editor .page-title').click()
  await member.keyboard.insertText('閲覧中の誤入力')
  assert.equal(await member.locator('#editor .page-title').textContent(),'引継ぎ事項')
  assert.ok(await member.evaluate(()=>{
    const original=window.noteEditor.state.doc
    window.noteEditor.commands.insertContent('コマンド経由の変更')
    return original.eq(window.noteEditor.state.doc)
  }),'閲覧中はエディターのコマンドからも変更できない')
  await roleForMember(owner,'editor')
  await member.locator('#shared-refresh').click()
  await member.locator('#shared-edit:enabled').waitFor()
  console.log('PASS: ワークスペース作成・ページコード参加・閲覧専用・編集権限付与')

  await owner.locator('#shared-edit').click()
  await mode(owner,true)
  const denied=await responseTo(member,'edit',()=>member.locator('#shared-edit').click())
  assert.equal(denied.ok(),false)
  await mode(member,false)
  await append(owner,'自動保存の確認')
  await status(owner,'保存済み')
  await member.locator('#shared-refresh').click()
  await member.locator('#editor').getByText('自動保存の確認').waitFor()
  await mode(member,false)
  await owner.locator('#shared-edit').click()
  await mode(owner,false)
  await member.locator('#shared-refresh').click()
  await member.locator('#shared-edit').click()
  await mode(member,true)
  await member.locator('#auto-save').uncheck()
  await append(member,'手動保存')
  await status(member,'未保存の変更')
  await member.keyboard.press('Control+s')
  await status(member,'保存済み')
  await append(member,'閉じる直前')
  assert.ok((await responseTo(member,'release',()=>member.keyboard.press('Control+w'))).ok())
  await owner.locator('#shared-refresh').click()
  await owner.locator('#editor').getByText('自動保存の確認手動保存閉じる直前').waitFor()
  await owner.locator('#shared-edit').click()
  await mode(owner,true)
  await owner.locator('#shared-edit').click()
  await mode(owner,false)
  console.log('PASS: 同じページの排他・自動保存・読込更新・手動保存・タブを閉じる際の保存と解除')

  await owner.locator('#pages').getByText('個人の原稿').click()
  await owner.locator('#shared-bar').waitFor({state:'hidden'})
  await owner.locator('#page-menu').click()
  await owner.locator('#shared-publish').click()
  await submit(owner)
  await mode(owner,false)
  await owner.locator('#editor').getByText('個人の原稿').waitFor()
  await member.locator('#shared-pages').getByText('引継ぎ事項').click()
  await mode(member,false)
  const both=async action=>Promise.all([owner,member].map(action))
  await both(page=>page.locator('#shared-edit').click())
  await both(page=>mode(page,true))
  await append(owner,'別ページで編集')
  await append(member,'同時に編集')
  await both(page=>page.locator('#shared-edit').click())
  await both(page=>mode(page,false))
  await owner.reload()
  await owner.locator('#shared-pages').getByText('営業チーム').click()
  await owner.locator('#shared-pages').getByText('個人の原稿').click()
  await mode(owner,false)
  await owner.locator('#editor').getByText('別ページで編集').waitFor()
  await owner.locator('#shared-pages').getByText('社内資料').click()
  await owner.locator('#shared-pages').getByText('引継ぎ事項').click()
  await owner.locator('#editor').getByText(/閉じる直前同時に編集/).waitFor()
  await mode(owner,false)
  await owner.locator('#pages').getByText('個人の原稿').click()
  await owner.locator('#editor .tiptap[contenteditable=true]').waitFor()
  assert.equal(await owner.locator('#editor').getByText('別ページで編集').count(),0)
  console.log('PASS: 個人ページの共有コピー・別ページの同時編集・再読込・原本維持')
  await historyAndPermissions(owner,member,target)
  assert.deepEqual(errors,[])
  console.log('PASS: 画面例外なし')
}finally{
  await browser?.close()
  server.stdin.end('\n')
  await exited
}
