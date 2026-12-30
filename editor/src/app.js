import {tabWindows} from './tab-windows.js'
import {initWindowBar,nativeHost} from './window-bar.js'
import {createTabStrip} from './tab-strip.js'
import {pageActions} from './page-actions.js'
import {initPageSearch} from './page-search.js'
import {showTemplates} from './templates.js'
import {diagramPending,ownsDiagram,focusDiagram} from './diagram-window.js'
import './editor.js'
import {prepareOpening} from './opening.js'
import {showSettings,applyAppearance} from './settings.js'
import {Autosave,saveTransport} from './autosave.js'
import {initSidebar} from './sidebar.js'
import {initShared,copyCode} from './shared.js'
import {sharedKey,setSharedInfo,sharedPageControls,publishSnapshot} from './shared-page.js'
import {isExcel,chooseSheets,showImport,filePayload,acceptFiles,saveExternal,confirmExternal,confirmSafeImport} from './transfer.js'
import {createTree} from './tree.js'
import {icon,iconButton,setupIcons,setupFormatTooltips} from './icons.js'

const byId=id=>document.getElementById(id)
const launchParams=new URLSearchParams(location.search),launch={id:launchParams.get('page'),source:launchParams.get('source'),nonce:launchParams.get('transfer')}
const detachedWindow=!!launch.nonce
const launching=launchParams.get('intro')==='1'
const opening=prepareOpening(!launching&&!detachedWindow&&!!location.hash)
setupIcons();setupFormatTooltips()
const token=location.hash.slice(1)||sessionStorage.getItem('potion-token')
if(token) sessionStorage.setItem('potion-token',token)
history.replaceState(null,'','/')
const client=crypto.randomUUID(), tabs=new Map(),closingTabs=new Map()
const settingsUpdates=new BroadcastChannel('potion-settings')
let windows,shared,actions,refreshSearch;let sidebar,creationTail=Promise.resolve(),openSequence=0,deleting=false
let lastExport=null,fileBusy=0,deletingIds=new Set()
let tree,current=null,pages=[],root='',active=true,closing=false,restoring=true,importBusy=0,navigation=Promise.resolve()
let preferences={recentEmoji:[],sidebarPinned:true,sidebarWidth:236,tabs:[],activeTab:'',dark:false}, preferencesReady=true
let preferenceTimer,preferenceTail=Promise.resolve(),preferencePatch={}

async function api(name,data={}) {
  const response=await fetch('/api/'+name,{method:'POST',headers:{'X-Potion-Token':token||'','Content-Type':'application/json'},
    body:JSON.stringify({...data,client}),signal:AbortSignal.timeout(['image-reference','export','diagram-export','external-save','external-open','shared','templates'].includes(name)||(name==='settings'&&data.action==='export')?130000:name==='import'?60000:30000)})
  const result=await response.json()
  if(!response.ok) throw Object.assign(Error(result.error||'処理を完了できませんでした。'),{passwordRequired:result.passwordRequired})
  return result
}
const cancelImport=document.createElement('button')
cancelImport.id='cancel-import';cancelImport.textContent='中止';cancelImport.hidden=true
byId('notice').append(cancelImport)
function notice(text,error=false,cancel=null) {
  cancelImport.hidden=!cancel;cancelImport.onclick=cancel
  byId('export-actions').hidden=true
  byId('notice').hidden=!text; byId('notice-text').textContent=text
  byId('notice').setAttribute('role',error?'alert':'status')
  byId('notice-force').hidden=!error
  byId('protect').hidden=!error||!current; byId('retry').hidden=!error||!current
}
function report(error) { notice(error.message,true) }
for(const [id,label] of [['notice','通知を閉じる'],['connection-warning','接続警告を閉じる']]){
  const bar=byId(id),close=document.createElement('button')
  close.id=id+'-close'
  iconButton(close,'close',label)
  // 表示だけを閉じる。保存の成否や再接続処理には触れない。
  close.onclick=()=>{bar.hidden=true}
  bar.append(close)
}
function updateState(tab) {
  if(tab.error&&!tab.revision){pages=pages.filter(p=>p.id!==tab.id);renderPages()}
  renderTabs();renderUpdated()
  if(tab.id!==current) return
  byId('auto-save').checked=autosave.automatic(tab)
  sharedControls.render(tab)
  byId('page-kind').textContent=tab.recovery?'保護データ':tab.temporary?'一時ページ':tab.shared?'共有ページ':tab.external?'元ファイル':'ページ'
  byId('save').title=tab.external?tab.external.filename+' を上書き (Ctrl+S)':'保存 (Ctrl+S)'
  const text=tab.recovery?'プレビュー':tab.temporary?'閉じると破棄':tab.transient?'未入力':tab.error?'保存できていません':tab.saving?'保存中…':autosave.dirty(tab)?'未保存の変更':'保存済み'
  byId('status').title=tab.temporary&&!tab.recovery?'一時ページは保存されません。タブや画面を閉じると内容が消えます。':''
  byId('status').textContent=restoring||tab.loading?'読み込み中…':tab.shared&&!tab.shared.editing?'':text
  if(tab.error) notice(tab.error.message+' 編集内容は残っています。再試行するか、別ページに保護してください。',true)
}
let mutationTail=Promise.resolve(),deleteTail=Promise.resolve()
const titleCache=new Map()
function enqueueMutation(action){const task=mutationTail.catch(()=>{}).then(action);mutationTail=task.catch(()=>{});return task}
const workerSend=saveTransport(token,client)
function sharedSaved(tab,document,revision=tab.revision,previousRevision=null){
  const title=document.content[0].content?.map(node=>node.text).join('')||'無題'
  shared.saved(tab.shared.workspace,tab.shared.id,title,document.attrs?.icon||'',revision,previousRevision)
}
const send=value=>enqueueMutation(()=>{
  const tab=tabs.get(value.id)||closingTabs.get(value.id)
  if(tab?.shared){
    if(!tab.shared.editing||tab.shared.releasing)throw Error('共有ページの編集を開始してください。')
    return workerSend({...value,workspace:tab.shared.workspace,pageId:tab.shared.id}).then(result=>{
      sharedSaved(tab,value.document,result.revision,value.revision)
      return result
    })
  }
  if(tab?.external)return saveExternal(api,tab.external,value)
  return tab?.protected?api('save',value):workerSend(value)
})
send.forget=workerSend.forget
const autosave=new Autosave(id=>Note.snapshotFor(id),send,updateState)
const sharedControls=sharedPageControls({api,active:()=>tabs.get(current),autosave,navigate,notice,updateState,saved:sharedSaved})
const sharingBusy=()=>shared?.busy||actions?.busy||[...tabs.values()].some(tab=>tab.shared?.busy)
function hasUnsaved() { return [...tabs.values(),...closingTabs.values()].some(tab=>autosave.dirty(tab)||tab.pending)||importBusy>0||fileBusy>0||tree?.busy||windows?.busy||sharingBusy()||diagramPending() }

function previewAppearance(value) {
  applyAppearance(value)
  tabStrip.setRows(value.tabRows)
  sidebar?.apply(value)
}
function applySettings(value) {
  autosave.enabled=value.autoSave!==false;byId('auto-save').checked=autosave.automatic(tabs.get(current))
  previewAppearance(value);renderRecent()
  autosave.idle=value.saveIdle||1500;autosave.interval=value.saveInterval||10000
  for(const tab of tabs.values())autosave.schedule(tab)
}
settingsUpdates.onmessage=({data})=>{
  if(!preferencesReady||!data||!sidebar)return
  Object.assign(preferences,data)
  applySettings(preferences)
  document.querySelector('.settings-hub')?.dispatchEvent(new CustomEvent('settings-updated',{detail:data}))
  actions?.render()
}
function showExport(result) { notice('書き出しました: '+result.path);lastExport=result.exportId;byId('export-actions').hidden=false }
function queuePreferences(patch) {
  Object.assign(preferences,patch); Object.assign(preferencePatch,patch)
  clearTimeout(preferenceTimer)
  preferenceTimer=setTimeout(()=>flushPreferences().catch(report),400)
}
async function flushPreferences() {
  clearTimeout(preferenceTimer)
  if(!preferencesReady || !Object.keys(preferencePatch).length) return preferenceTail
  const patch=preferencePatch; preferencePatch={}
  preferenceTail=preferenceTail.catch(()=>{}).then(()=>api('preferences',{patch}))
  return preferenceTail
}
function rememberTabs() {
  if(restoring||detachedWindow)return
  const ids=[...tabs.values()].filter(t=>!t.external&&!t.shared&&!t.temporary&&!t.loading&&t.revision&&!t.deleting).map(t=>t.id)
  queuePreferences({tabs:ids,activeTab:ids.includes(current)?current:''})
}
function forgetProtectedTitle(id){
  titleCache.delete(id)
  const page=pages.find(p=>p.id===id)
  if(page)Object.assign(page,{protected:true,title:'保護されたページ',icon:''})
}
function titleFor(id) {
  if(tabs.get(id)?.temporary){
    const title=Note.tabInfo(id).title
    return title&&title!=='無題'?title:'一時ページ'
  }
  if(tabs.get(id)?.shared)return Note.tabInfo(id).title||'共有ページ'
  if(tabs.get(id)?.external)return tabs.get(id).external.filename
  const raw=key=>Note.tabInfo(key).title||titleCache.get(key)?.title||pages.find(p=>p.id===key)?.title||'無題'
  if(raw(id)!=='無題')return raw(id)
  const used=new Set(pages.map(p=>raw(p.id)));let n=1
  for(const page of pages.filter(p=>raw(p.id)==='無題')){while(used.has('無題'+n))n++;if(page.id===id)return '無題'+n;used.add('無題'+n++)}
  while(used.has('無題'+n))n++;return '無題'+n
}
Note.displayTitle=()=>current?titleFor(current):null
Note.diagramApi=(_,data)=>api('diagram-export',data)
Note.activateDiagramTab=id=>navigate(()=>activate(id),true)
Note.flushCurrent=()=>autosave.flush(tabs.get(current))
Note.pageMetadata=()=>tabs.get(current)?.metadata||{}
Note.externalFile=()=>tabs.get(current)?.external
Note.sharedPage=()=>tabs.get(current)?.shared
Note.recoveryPage=(id=current)=>!!tabs.get(id)?.recovery
Note.temporaryPage=(id=current)=>!!tabs.get(id)?.temporary
async function foreground(action,text){
  const dialog=document.createElement('dialog');dialog.className='settings-dialog';dialog.textContent=text;dialog.oncancel=e=>e.preventDefault();document.body.append(dialog);dialog.showModal();fileBusy++
  try{return await action()}finally{fileBusy--;dialog.close();dialog.remove()}
}
async function setPassword(id=current){
  const tab=tabs.get(id);if(!tab||tab.loading||tab.shared||tab.temporary)return
  if(tab.protected){notice('このページはパスワードで保護されています。');return}
  const password=await passwordDialog(true);if(password===null)return
  Note.setTabsEditable([tab.id],false);fileBusy++
  try{await autosave.flush(tab);const result=await foreground(()=>api('protect',{id:tab.id,revision:tab.revision,password}),'ページを暗号化しています');Object.assign(tab,result);workerSend.forget(tab.id);await refreshPages();renderTabs();notice('🔒 パスワードで保護しました。')}
  finally{fileBusy--;Note.setTabsEditable([tab.id],true)}
}
async function pageProtection(id,action){
  await openPage(id)
  const tab=tabs.get(id);if(!tab||tab.loading||tab.moving||tab.deleting)return
  if(action==='protect')return setPassword(id)
  if(action==='unlock'){notice('保護を解除して開きました。閉じると再びロックされます。');return}
  if(!tab.protected)return
  if(!confirm('このページのパスワード保護を削除しますか？以後はパスワードなしで開けます。既存の保護コピーは暗号化されたまま残します。'))return
  Note.setTabsEditable([id],false);fileBusy++
  try{await autosave.flush(tab);Object.assign(tab,await api('unprotect',{id,revision:tab.revision}));workerSend.forget(id);await refreshPages();notice('ページのパスワード保護を削除しました。')}
  finally{fileBusy--;Note.setTabsEditable([id],true)}
}
function renderUpdated(){
  const title=byId('editor').querySelector('.page-title');let label=byId('updated-at')
  if(!label){label=document.createElement('div');label.id='updated-at';byId('paper').append(label)}
  const value=tabs.get(current)?.metadata?.updatedAt,date=new Date(value),seconds=Math.max(0,(Date.now()-date.getTime())/1000)
  label.hidden=!title||!value||!Number.isFinite(seconds)||!!tabs.get(current)?.loading
  if(label.hidden)return
  const pad=n=>String(n).padStart(2,'0'),exact=`${date.getFullYear()}/${pad(date.getMonth()+1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  label.textContent='最終更新：'+(seconds<60?'たった今':seconds<3600?Math.floor(seconds/60)+'分前':seconds<86400?Math.floor(seconds/3600)+'時間前':seconds<172800?'1日前':exact)
  label.title=exact;label.style.top=(title.getBoundingClientRect().bottom-byId('paper').getBoundingClientRect().top+4)+'px'
  label.style.left=(title.getBoundingClientRect().left-byId('paper').getBoundingClientRect().left)+'px'
}
setInterval(renderUpdated,10000);addEventListener('resize',renderUpdated)
for(const [button,key] of [['recent-label','recentCollapsed'],['pages-label','pagesCollapsed']])byId(button).onclick=()=>{queuePreferences({[key]:!preferences[key]});renderRecent()}
const tabStrip=createTabStrip(byId('tabs'),{
  select:id=>navigate(()=>activate(id)),close:requestClose,bind:(item,id)=>windows?.bind(item,id),
  titleFor,info:id=>Note.tabInfo(id),dirty:tab=>autosave.dirty(tab)
})
function renderTabs(quiet=false){
  byId('recovery-bar').hidden=!tabs.get(current)?.recovery
  tabStrip.render(tabs,current,quiet)
  actions?.controls()
  byId('paper').setAttribute('aria-labelledby',current?'tab-'+current:'')
}
function reorderTab(id,target,after){
  if(id===target||!tabs.has(id)||!tabs.has(target))return
  const order=[...tabs.values()].filter(tab=>tab.id!==id)
  order.splice(order.indexOf(tabs.get(target))+(after?1:0),0,tabs.get(id))
  tabs.clear()
  for(const tab of order)tabs.set(tab.id,tab)
}
const recentFiles=new Map()
function updateRecents(recentPages,opened){
  const recentOpened=Object.fromEntries(recentPages.map(id=>[id,id===opened?Date.now():preferences.recentOpened?.[id]||0]))
  queuePreferences({recentPages,recentOpened})
}
function rememberPage(id){
  if(preferences.keepHistory===false)return
  const tab=tabs.get(id)
  if(tab?.shared||tab?.temporary||tab?.transient||(tab?.external&&!tab.recentId))return
  const key=tab?.recentId||id
  const recentPages=[key,...(preferences.recentPages||[]).filter(item=>item!==key)].slice(0,50)
  updateRecents(recentPages,key)
  for(const item of recentFiles.keys())if(!recentPages.includes(item))recentFiles.delete(item)
  renderRecent()
}
async function reopenFile(id){
  if(fileBusy||closing||restoring)return
  const tab=[...tabs.values()].find(tab=>tab.recentId===id)
  if(tab){
    if(current===tab.id)rememberPage(tab.id)
    else await navigate(()=>activate(tab.id))
    return
  }
  const entry=recentFiles.get(id)
  if(!entry.dropped)return openExternal(null,null,id)
  // ドロップ元のパスは取得できない。ハンドルを失った場合は同名ファイルを選び直す。
  let handle=entry.handle
  try{
    if(!handle){
      if(!window.showOpenFilePicker)throw Error('元ファイルをもう一度ドロップしてください。')
      const selected=await window.showOpenFilePicker()
      handle=selected[0]
    }
    const file=await handle.getFile()
    if(file.name!==entry.filename)throw Error(entry.filename+' を選んでください。')
    return openExternal(file,handle,id)
  }catch(error){
    if(error.name==='AbortError')return
    entry.handle=null
    throw error
  }
}
for(const id of ['recent-label','recent-pages'])byId(id).oncontextmenu=event=>{
  event.preventDefault();event.stopPropagation()
  shared.menu(event.target.closest('button')||byId('recent-label'),[
    ['hide','close','カテゴリを非表示',()=>{queuePreferences({hideRecent:true});renderRecent();settingsUpdates.postMessage({hideRecent:true})}]
  ])
}
function renderRecent(){
  const list=byId('recent-pages');list.replaceChildren();const count=preferences.hideRecent||preferences.keepHistory===false?0:preferences.recentPageCount??5
  byId('recent-label').hidden=!count;list.hidden=!count||preferences.recentCollapsed;byId('recent-label').setAttribute('aria-expanded',String(!preferences.recentCollapsed));byId('pages').hidden=!!preferences.pagesCollapsed;byId('pages-label').setAttribute('aria-expanded',String(!preferences.pagesCollapsed))
  for(const id of (preferences.recentPages||[]).filter(id=>!deletingIds.has(id)&&(recentFiles.has(id)||pages.some(p=>p.id===id))).slice(0,count)){
    const file=recentFiles.get(id)
    const button=document.createElement('button');button.className='page-row';button.dataset.id=id
    const label=document.createElement('span');label.textContent=file?.filename||titleFor(id)
    button.title=file?'外部ファイル · '+file.filename:label.textContent
    button.append(icon(file?'file':'clock'),label)
    button.onclick=()=>file?reopenFile(id).catch(report):requestOpen(id)
    list.append(button)
  }
}
Note.revealFolder=index=>{
  sidebar.show()
  const state=tabs.get(current)?.shared
  if(state)return shared.pathFor(state,index)
  if(preferences.pagesCollapsed)byId('pages-label').click()
  tree?.reveal(current,index)
}
Note.folderPath=()=>tabs.get(current)?.shared?(shared?.pathFor(tabs.get(current).shared)||[tabs.get(current).shared.name]):tree?.path(current)||[]
Note.blockTargets=()=>Note.temporaryPage()?[]:pages.filter(page=>{
  const tab=tabs.get(page.id)
  return page.id!==current&&!page.invalid&&!page.protected&&!tab?.protected&&!tab?.external&&
    !tab?.loading&&!tab?.deleting&&!closingTabs.has(page.id)&&!deletingIds.has(page.id)&&(!tab||tab.revision)
}).map(page=>({id:page.id,label:titleFor(page.id),path:tree.path(page.id).join(' / ')}))

Note.moveToPage=async(id,nodes,remove)=>{
  const source=tabs.get(current),dest=tabs.get(id),target=Note.blockTargets().find(item=>item.id===id)
  if(!source||!target||closing||fileBusy||restoring||source.moving||dest?.moving||ownsDiagram(id)||ownsDiagram(current))
    throw Error('ページの処理を終えてから移動してください。')
  if(source.protected&&!confirm('このブロックをパスワード保護のないページへ移動しますか？'))return
  await foreground(async()=>{
    if(dest?.pending)await dest.pending
    if(dest&&autosave.dirty(dest)){
      if(!autosave.automatic(dest)||dest.error)throw Error('先に移動先のページを保存してください。')
      await autosave.flush(dest)
    }
    const page=dest?{...Note.snapshotFor(id),revision:dest.revision}:await api('read',{id,skipProtected:true})
    const media={},original=Note.duplicateSnapshotFor(source.id)
    const includeImage=child=>{
      if(child.type.name!=='image')return
      const key=child.attrs.src
      if(key.startsWith('potion-asset:')){
        page.assets[key]=original.assets[key]
        media[key]=original.assets[key]
      }else if(original.previews[key])media[key]=original.previews[key]
    }
    for(const node of nodes){includeImage(node);node.descendants(includeImage)}
    // 競合・通信失敗時には移動元を変更しない。開いている移動先も同じ版に揃える。
    const append=dest&&Note.prepareAppend(id,nodes,media)
    page.document.content.push(...nodes.map(node=>node.toJSON()))
    window.noteEditor.schema.nodeFromJSON(page.document).check()
    const result=await enqueueMutation(()=>api('save',{id,revision:page.revision,document:page.document,assets:page.assets}))
    if(dest){
      append()
      dest.revision=result.revision;dest.metadata=result.metadata
    }
    remove()
    renderPages()
    if(autosave.automatic(source))await autosave.flush(source)
  },'「'+target.label+'」にブロックを移動しています…')
  notice('「'+target.label+'」に移動しました。'+(autosave.dirty(source)?'移動元の変更を保存してください。':''))
}

function renderPages() { tree?.render();shared?.render();actions?.render();renderRecent();Note.refreshOutline();refreshSearch?.() }
async function refreshPages() {
  const info=await api('list',{brief:true});pages=[...info.pages,...pages.filter(p=>tabs.has(p.id)&&!info.pages.some(item=>item.id===p.id))];root=info.root
  byId('version').textContent=info.version;if(tree)await tree.refresh();renderPages()
}
let copies=[]
const recoveryChannel=new BroadcastChannel('potion-recovery-'+location.port)
const previewId=item=>'recovery-'+item.id
const copyKey=({id,digest})=>({id,digest})
async function forgetCopy(item){
  copies=copies.filter(entry=>entry.id!==item.id||entry.digest!==item.digest)
  const tab=tabs.get(previewId(item))
  if(tab?.recovery?.digest===item.digest)await removeFinishedTab(tab)
  renderRecoveries()
}
recoveryChannel.onmessage=event=>navigate(()=>forgetCopy(event.data))
async function previewCopy(item){
  const id=previewId(item)
  if(tabs.has(id)){activate(id);return}
  if(item.protected){
    const password=await passwordDialog()
    if(password===null)return
    await api('unlock',{id:item.id,password,recovery:true})
  }
  const page=await api('recovery-preview',copyKey(item))
  newTemporaryPage(item,page)
}
async function restoreCopy(item){
  await previewCopy(item)
  const page=tabs.get(previewId(item))?.source
  if(!page)return
  const target=tabs.get(page.id)
  if(closingTabs.has(page.id)||deletingIds.has(page.id)||target&&
    (target.loading||target.saving||autosave.dirty(target)||target.revision!==page.revision||ownsDiagram(page.id))){
    throw Error('元ページに変更があります。保存してから保護データを開き直してください。')
  }
  if(target)Note.setTabsEditable([target.id],false)
  try{
    const result=await api('restore',{...copyKey(item),revision:page.revision})
    if(target&&tabs.get(target.id)===target){
      Note.reloadBackground(target.id,Note.duplicateSnapshotFor(previewId(item)))
      workerSend.forget(target.id)
      Object.assign(target,result)
      titleCache.delete(target.id)
    }
    recoveryChannel.postMessage(copyKey(item))
    await forgetCopy(item)
    await refreshPages()
    await openPage(result.id)
    notice('保護データを復元しました。')
  }finally{if(target&&tabs.has(target.id))Note.setTabsEditable([target.id],true)}
}
async function discardCopies(items){
  for(const item of items){
    await api('recovery-delete',copyKey(item))
    recoveryChannel.postMessage(copyKey(item))
    await forgetCopy(item)
  }
}
function renderRecoveries(info){
  if(info)copies=info.recovery
  const list=byId('recovery'),label=byId('recovery-label')
  label.hidden=!copies.length
  list.hidden=!copies.length||label.getAttribute('aria-expanded')==='false'
  list.replaceChildren()
  for(const item of copies){
    const button=document.createElement('button'),title=document.createElement('span')
    button.className='page-row recovery-row'
    title.textContent=button.title=item.title
    button.append(icon('file'),title)
    button.disabled=!!item.invalid
    button.onclick=()=>navigate(()=>previewCopy(item))
    button.oncontextmenu=event=>{
      event.preventDefault();event.stopPropagation()
      shared.menu(button,[
        ['new-tab','plus','新しいタブで開く',()=>navigate(()=>previewCopy(item))],
        ['restore','undo','復元',()=>navigate(()=>restoreCopy(item))],['divider'],
        ['delete','trash','削除',()=>navigate(()=>discardCopies([item]))],
        ['delete-all','trash','全て削除',()=>{
          const items=copies.filter(entry=>!entry.invalid)
          if(confirm('保護データを全て削除しますか？（'+items.length+'件）元ページは残ります。'))return navigate(()=>discardCopies(items))
        }]
      ])
    }
    list.append(button)
  }
}
byId('recovery-label').onclick=event=>{
  const label=event.currentTarget
  label.setAttribute('aria-expanded',String(label.getAttribute('aria-expanded')!=='true'))
  renderRecoveries()
}
byId('restore-copy').onclick=()=>{const item=tabs.get(current)?.recovery;if(item)navigate(()=>restoreCopy(item))}
byId('discard-copy').onclick=()=>{const item=tabs.get(current)?.recovery;if(item)navigate(()=>discardCopies([item]))}
function checkCapacity(){
  const count=[...tabs.values()].filter(t=>!t.deleting).length
  if(count>=100)throw Error('タブは100件までです。タブを閉じてから開いてください。')
}
function navigate(action,propagate=false) {
  if(closing||restoring) return
  navigation=navigation.catch(()=>{}).then(()=>{
    if(importBusy || window.noteEditor.view.composing) throw Error('画像の取込や文字の変換を終えてから切り替えてください。')
    return action()
  }).catch(error=>{report(error);if(propagate)throw error})
  return navigation
}
function requestOpen(id){
  if(deletingIds.has(id))return
  if(closing||restoring)return
  if(importBusy||window.noteEditor.view.composing){report(Error('取込や文字の変換を終えてから切り替えてください。'));return}
  const task=openPage(id).catch(report)
  navigation=Promise.all([navigation.catch(()=>{}),task]).then(()=>{})
  return task
}
function isEmptyPage(tab){
  if(!tab||tab.external||tab.shared||tab.temporary||tab.loading||tab.deleting)return false
  const doc=Note.snapshotFor(tab.id).document
  const meaningful=node=>!!node.text?.trim()||['image','horizontalRule','tableOfContents','table'].includes(node.type)||(node.content||[]).some(meaningful)
  return !doc.attrs?.icon&&!meaningful(doc)
}
function leavePage(tab){
  if(tab.deleting||tab.temporary)return
  titleCache.set(tab.id,Note.tabInfo(tab.id))
  if(ownsDiagram(tab.id)&&isEmptyPage(tab))return
  if(isEmptyPage(tab))queueMicrotask(()=>deletePage({id:tab.id,kind:'page'},true).catch(report))
  else if(autosave.automatic(tab))autosave.save(tab).catch(()=>{})
}
byId('auto-save').onchange=()=>{
  const tab=tabs.get(current),enabled=byId('auto-save').checked
  if(tab?.temporary)return
  if(tab?.autoSave!==undefined){tab.autoSave=enabled;autosave.schedule(tab);return}
  autosave.enabled=enabled;queuePreferences({autoSave:enabled})
  for(const tab of tabs.values())autosave.schedule(tab)
}
function activate(id) {
  openSequence++
  if(!tabs.has(id)||tabs.get(id).deleting||current===id) return
  const previous=tabs.get(current)
  if(previous&&!previous.loading)leavePage(previous)
  if(!tabs.get(id).loading)Note.openTab(id);current=id;loadingState()
  renderPages();updateState(tabs.get(id));notice('')
  if(tabs.get(id).error) updateState(tabs.get(id))
  rememberPage(id);rememberTabs();sidebar?.closeDrawer()
}
function loadingState(){
  const loading=!!tabs.get(current)?.loading
  if(loading)byId('status').textContent='読み込み中…'
  byId('page-loading').hidden=!loading;byId('paper').inert=loading;byId('paper').classList.toggle('page-is-loading',loading)
  for(const id of ['save','page-menu','open'])byId(id).disabled=loading
  if(tabs.has(current))sharedControls.render(tabs.get(current))
  renderUpdated()
}
function passwordDialog(confirmPassword=false){return new Promise(resolve=>{
  const dialog=document.createElement('dialog');dialog.className='settings-dialog password-dialog'
  const heading=document.createElement('h2');heading.textContent=confirmPassword?'パスワード保護':'保護ページを開く';dialog.append(heading)
  const inputs=[]
  for(const label of confirmPassword?['パスワード','パスワード（確認）']:['パスワード']){const input=document.createElement('input');input.type='password';input.autocomplete='off';input.maxLength=1024;input.placeholder=label;input.setAttribute('aria-label',label);dialog.append(input);inputs.push(input)}
  const error=document.createElement('p');error.setAttribute('role','alert');dialog.append(error)
  let result=null
  const ok=document.createElement('button');ok.textContent=confirmPassword?'保護する':'開く';ok.onclick=()=>{if(!inputs[0].value||inputs[1]&&inputs[0].value!==inputs[1].value){error.textContent='パスワードを入力し、確認欄を一致させてください。';return}result=inputs[0].value;dialog.close()}
  const cancel=document.createElement('button');cancel.textContent='キャンセル';cancel.onclick=()=>dialog.close();dialog.append(cancel,ok)
  dialog.onkeydown=e=>{e.stopPropagation();if(e.key==='Enter'){e.preventDefault();ok.click()}}
  dialog.onclose=()=>{inputs.forEach(i=>i.value='');dialog.remove();resolve(result)};document.body.append(dialog);dialog.showModal();inputs[0].focus()
})}
async function readPage(id,automatic=false){
  try{return await api('read',{id,skipProtected:automatic})}catch(error){
    if(!error.passwordRequired)throw error
    if(automatic)return null
    while(true){const password=await passwordDialog();if(password===null)throw Error('ページを開く操作をキャンセルしました。');try{return await foreground(async()=>{await api('unlock',{id,password});return api('read',{id})},'ページを復号しています')}catch(error){if(!error.passwordRequired)throw error;report(error)}}
  }
}
function openShared(workspace,id,name){
  return navigate(()=>openPage(sharedKey(workspace,id),false,false,null,{workspace,id,name,editing:false}))
}
async function reloadRenamed(workspace,id){
  const tab=tabs.get(sharedKey(workspace,id))
  if(!tab||tab.loading||tab.shared.editing||tab.shared.busy)return
  const revision=tab.revision
  try{
    const page=await api('shared',{action:'read',workspace,id})
    if(tabs.get(tab.id)!==tab||tab.shared.editing||tab.shared.busy||tab.revision!==revision)return
    if(current===tab.id)Note.reloadTab(tab.id,page,false)
    else Note.reloadBackground(tab.id,page)
    setSharedInfo(tab,page)
    sharedSaved(tab,page.document)
    updateState(tab)
  }catch{notice('名前を変更しました。開いている共有ページは「最新版を表示」で更新してください。')}
}
function closeRemoved(workspace,pageIds){
  pageIds??=[...tabs.values()].filter(tab=>tab.shared?.workspace===workspace).map(tab=>tab.shared.id)
  for(const pageId of pageIds){
    const tab=tabs.get(sharedKey(workspace,pageId))
    if(tab&&!tab.shared.editing&&!tab.shared.busy)requestClose(tab.id)
  }
}
async function openPage(id,background=false,automatic=false,before=null,location=null) {
  if(closingTabs.has(id)){tabs.set(id,closingTabs.get(id));closingTabs.delete(id);activate(id);return}
  if(tabs.has(id)){if(!background)activate(id);return}
  checkCapacity();const previous=current
  if(!background&&tabs.get(previous)&&!tabs.get(previous).loading)leavePage(tabs.get(previous))
  const tab={id,loading:true,change:0,committed:0,error:null,metadata:{},shared:location}
  tabs.set(id,tab)
  if(before)reorderTab(id,before,false)
  if(!background){current=id;openSequence++;loadingState()}renderTabs(automatic)
  try{
    const page=location?await api('shared',{action:'read',workspace:location.workspace,id:location.id}):await readPage(id,automatic)
    if(!page){tabs.delete(id);if(current===id)current=null;const summary=pages.find(p=>p.id===id);if(summary)Object.assign(summary,{protected:true,title:'保護されたページ',pending:false});renderPages();return false}
    if(tabs.get(id)!==tab)return
    Object.assign(tab,{loading:false,revision:page.revision,protected:page.protected,metadata:page.metadata||{},dirtySince:0,pending:null,saving:false})
    const summary=pages.find(p=>p.id===id)
    if(summary)delete summary.pending
    const selected=current
    if(location)setSharedInfo(tab,page)
    Note.openTab(id,page)
    if(location){
      Note.setTabsEditable([id],false)
      sharedSaved(tab,page.document)
    }
    if(selected!==id&&tabs.has(selected)&&!tabs.get(selected).loading)Note.openTab(selected)
    if(current===id){if(!automatic)rememberPage(id);notice('');updateState(tab)}
    renderPages();rememberTabs()
    return true
  }catch(error){
    if(tabs.get(id)===tab){tabs.delete(id);if(current===id){current=null;const next=tabs.has(previous)?previous:[...tabs.keys()][0];if(next)activate(next)}}
    throw error
  }finally{loadingState();renderTabs()}
}
// 一時ページは保管庫のIDを持たず、現在のウィンドウ内のエディターだけで扱う。
function newTemporaryPage(recovery=null,source=null){
  checkCapacity()
  openSequence++
  const previous=tabs.get(current)
  if(previous&&!previous.loading&&previous.id!==source?.id)leavePage(previous)
  const id=recovery?previewId(recovery):'private-'+crypto.randomUUID()
  const tab={id,temporary:true,recovery,returnTo:previous?.id,source:source&&{id:source.id,revision:source.revision},metadata:{},change:0,committed:0}
  tabs.set(id,tab)
  current=id
  Note.openTab(id,source||{document:{type:'doc',content:[{type:'pageTitle'},{type:'paragraph'}]}})
  if(recovery)Note.setTabsEditable([id],false)
  loadingState();renderPages();updateState(tab);sidebar?.closeDrawer()
  window.noteEditor.commands.focus('start')
}
async function newPage(parent=tree?.parent,snapshot=null,copy=true,manual=false,recentId=null) {
  openSequence++
  checkCapacity()
  const id=crypto.randomUUID().replaceAll('-',''),previous=tabs.get(current)
  if(previous&&!previous.loading)leavePage(previous)
  const used=new Set(pages.map(p=>titleFor(p.id)));let suffix=1;while(used.has('無題'+suffix))suffix++
  const document=snapshot?structuredClone(snapshot.document):{type:'doc',content:[{type:'pageTitle'},{type:'paragraph'}]}
  if(snapshot&&copy){const title=document.content[0];const base=title.content?.map(n=>n.text||'').join('')||'無題';let name=base+' のコピー',n=2;while(used.has(name))name=base+' のコピー '+n++;title.content=[{type:'text',text:name}]}
  Note.openTab(id,{document,assets:snapshot?.assets||{},previews:snapshot?.previews||{},revision:null})
  const tab={id,revision:null,metadata:{},change:snapshot?1:0,committed:0,transient:!snapshot,dirtySince:snapshot?Date.now():0,error:null,pending:null,saving:false}
  if(manual)tab.autoSave=false
  tab.recentId=recentId
  tabs.set(id,tab);current=id;loadingState();pages.push({id,title:titleFor(id),parent});rememberPage(id);renderPages();updateState(tab);rememberTabs();window.noteEditor.commands.focus('start')
  tab.afterSave=async()=>{
    rememberTabs();await flushPreferences()
    if(!pages.some(p=>p.id===id))pages.push({id,title:titleFor(id),parent})
    if(tab.placing||tab.placed)return
    tab.placing=true
    creationTail=creationTail.catch(()=>{}).then(async()=>{await tree?.place(id,parent);tab.placed=true;await refreshPages()}).catch(report).finally(()=>{tab.placing=false})
    if(parent)await creationTail
  }
  if(snapshot&&!manual)autosave.save(tab).catch(error=>{pages=pages.filter(p=>p.id!==id);renderPages();report(Error('作成できなかったため一覧を戻しました。入力内容は未保存のタブに残しています。'+error.message))})
}
function requestClose(id){
  if(closing||restoring||importBusy||window.noteEditor.view.composing)return
  closeTab(id).catch(report)
}
// 一括操作では1件ずつ保存と確認を待ち、失敗またはキャンセル時に打ち切る。
async function closeTabs(ids){
  if(closing||restoring||fileBusy||importBusy||window.noteEditor.view.composing)return
  const targets=ids.map(id=>tabs.get(id)).filter(Boolean)
  if(preferences.confirmBulkClose&&targets.length>1&&!confirm(targets.length+'枚のタブを閉じますか？'))return
  fileBusy++
  try{
    for(const tab of targets){
      if(tabs.get(tab.id)!==tab)continue
      if(tab.moving||tab.deleting||tab.shared?.busy||windows.busy||window.noteEditor.view.composing)
        throw Error('処理中のタブがあります。操作が終わってからもう一度お試しください。')
      await closeTab(tab.id,false,true)
      if(tab.deleting)await deleteTail
      if(tabs.has(tab.id))break
    }
  }finally{fileBusy--}
}
async function removeFinishedTab(tab){
  const {id}=tab
  tabs.delete(id);autosave.forget(tab);Note.closeTab(id);titleCache.delete(id)
  if(current===id){
    current=null
    const next=tab.recovery&&tabs.has(tab.returnTo)&&!tabs.get(tab.returnTo).deleting?tab.returnTo:[...tabs.values()].find(t=>!t.deleting)?.id
    if(next)activate(next)
    else await newPage()
  }
  rememberTabs();renderTabs();renderPages()
}
async function closeTab(id,transferred=false,waitForSave=false) {
  const tab=tabs.get(id);if(!tab||tab.deleting||tab.moving)return
  if(ownsDiagram(id)){focusDiagram();throw Error('図の編集を閉じてから元のタブを閉じてください。')}
  if(tab.temporary)return removeFinishedTab(tab)
  if(tab.shared&&!tab.loading){
    if(tab.shared.busy)return
    tab.shared.busy=true
    try{await sharedControls.finish(tab)}
    finally{tab.shared.busy=false;updateState(tab)}
    return removeFinishedTab(tab)
  }
  if(tab.external){
    if(tab.confirming)return
    tab.confirming=true;fileBusy++
    Note.setTabsEditable([id],false)
    try{
      if(!await finishExternal(tab))return
      await api('external-close',{id})
      await removeFinishedTab(tab)
    }finally{
      tab.confirming=false;fileBusy--
      if(tabs.has(id))Note.setTabsEditable([id],true)
    }
    return
  }
  if(transferred){
    Note.setTabsEditable([id],false)
    try{if(!tab.transient)await autosave.flush(tab);if(tab.protected)await api('lock',{id})}
    catch(error){Note.setTabsEditable([id],true);throw error}
    if(tab.protected)forgetProtectedTitle(id)
    else titleCache.set(id,Note.tabInfo(id))
    tabs.delete(id);autosave.forget(tab);Note.closeTab(id)
    if(tab.transient)pages=pages.filter(p=>p.id!==id)
    if(current===id){current=null;const next=[...tabs.values()].find(t=>!t.deleting)?.id;if(next)activate(next)}
    rememberTabs();renderTabs();renderPages()
    if(!tabs.size){
      for(const pending of [...closingTabs.values()])await autosave.flush(pending)
      await deleteTail;await mutationTail;await creationTail;await tree.settled();await flushPreferences()
      if(!tabs.size&&!hasUnsaved()){await closeScreen();notice('タブを移動しました。このウィンドウは閉じられます。')}
    }
    return
  }
  if(isEmptyPage(tab)){return deletePage({id,kind:'page'},true)}
  titleCache.set(id,Note.tabInfo(id))
  if(tab.protected){
    Note.setTabsEditable([id],false)
    try{await foreground(async()=>{await autosave.flush(tab);await api('lock',{id})},'保護ページを保存して閉じています')}
    catch(error){Note.setTabsEditable([id],true);throw error}
    // ロック後は一覧やお気に入りに復号済みのタイトルとアイコンを残さない。
    forgetProtectedTitle(id)
    return removeFinishedTab(tab)
  }
  if(tab.loading){tabs.delete(id);if(current===id){current=null;const next=[...tabs.values()].find(t=>!t.deleting)?.id;if(next)activate(next);else await newPage()}loadingState();renderTabs();return}
  tabs.delete(id);closingTabs.set(id,tab)
  if(current===id){current=null;const next=[...tabs.values()].find(t=>!t.deleting)?.id;if(next)activate(next);else await newPage()}
  rememberTabs();renderTabs();renderPages()
  const saving=autosave.flush(tab).then(()=>{
    if(closingTabs.get(id)!==tab)return
    closingTabs.delete(id);autosave.forget(tab);Note.closeTab(id)
  }).catch(error=>{
    if(closingTabs.get(id)===tab){closingTabs.delete(id);tabs.set(id,tab);activate(id);rememberTabs()}
    const failure=Error('閉じたページを保存できなかったため、タブを戻しました。'+error.message)
    if(waitForSave)throw failure
    report(failure)
  })
  if(waitForSave)await saving
}
addEventListener('potion-change',()=>{
  const tab=tabs.get(current);if(!tab||tab.loading||!active)return
  if(tab.temporary){renderTabs();return}
  if(tab.shared&&!tab.shared.editing)return
  if(tab.transient){tab.transient=false;rememberPage(tab.id)}
  autosave.changed(tab);titleCache.set(tab.id,Note.tabInfo(tab.id))
  const page=pages.find(p=>p.id===current);if(page&&!tab.protected){const oldIcon=page.icon;page.title=titleFor(current);page.icon=Note.tabInfo(current).icon;if(oldIcon!==page.icon)renderPages()}
  // 入力ごとの全文比較・画像のJSON化・一覧全体の作り直しは行わない。
  renderRecent();const row=byId('pages').querySelector(`[data-id="${current}"] .tree-label`);if(row)row.textContent=titleFor(current)
  const pinned=byId('favorites').querySelector(`[data-id="${current}"]`)
  if(pinned)pinned.title=pinned.querySelector('span').textContent=titleFor(current)
})
document.addEventListener('compositionend',()=>{const tab=tabs.get(current);if(tab)autosave.schedule(tab)})
Note.bookmark=url=>api('bookmark',{url})
Note.importImage=async uri=>{importBusy++;try{return await api('image',{uri})}finally{importBusy--}}
Note.referenceImage=async()=>{importBusy++;try{return await api('image-reference')}finally{importBusy--}}
Note.getRecentEmoji=()=>preferences.recentEmoji
Note.rememberEmoji=emoji=>queuePreferences({recentEmoji:[emoji,...preferences.recentEmoji.filter(value=>value!==emoji)].slice(0,24)})

async function exportPage(format='markdown') {
  const id=current,tab=tabs.get(id)
  if(!tab||tab.loading||window.noteEditor.view.composing)throw Error('読み込みや文字の変換を終えてから書き出してください。')
  if(format==='pdf'||format==='print'){
    await Note.imagesReady()
    if(id!==current)return
    if(format==='pdf')notice('印刷画面のプリンターで「PDF として保存」を選んでください。')
    window.print();return
  }
  // 書き出す操作で外部文書を上書きしない。
  const folders=Note.folderPath()
  if(!tab.external)await autosave.flush(tab)
  const result=await api('export',tab.external||tab.shared?{format,...Note.snapshotFor(id),folders}:{id,format,folders})
  if(result.cancelled)return;showExport(result)
  if(['file','folder'].includes(preferences.openExport))await api('open-export',{exportId:result.exportId,target:preferences.openExport})
}
function convertDocument(result,warnings){
  if(result.kind==='potion')return result.document
  if(result.kind==='text')return Note.fromText(result.text,result.name)
  if(result.kind==='table'){
    const doc=Note.fromText('',result.name)
    doc.content[1]={type:'table',content:result.rows.map((row,index)=>({
      type:'tableRow',content:row.map(value=>({
        type:index?'tableCell':'tableHeader',
        content:value.split('\n').map(text=>({type:'paragraph',...(text?{content:[{type:'text',text}]}:{})}))
      }))
    }))}
    return doc
  }
  if(result.kind==='mermaid'){
    const doc=Note.fromText('',result.name)
    doc.content[1]={type:'codeBlock',attrs:{language:'mermaid',wrap:true},...(result.text?{content:[{type:'text',text:result.text}]}:{})}
    return doc
  }
  return Note.fromMarkdown(result.text,result.name,warnings,result.excelWidths)
}
function checkImportedDocument(document){
  // 保存側と同じ深さ・件数に収まらない文書を未保存タブに残さない。
  let count=0
  function visit(node,depth){
    if(depth>48||++count>30000)throw Error('文書のブロックが多すぎます。分割して開いてください。')
    for(const child of node.content||[])visit(child,depth+1)
  }
  visit(document,0)
  window.noteEditor.schema.nodeFromJSON(document).check()
}
async function openDocument(result){
  const warnings=new Set()
  if(result.warning)warnings.add(result.warning)
  let document
  try{
    document=convertDocument(result,warnings)
    checkImportedDocument(document)
  }catch(error){
    if(result.kind!=='markdown')throw error
    warnings.clear()
    warnings.add('ブロックに変換できないため、本文を行ごとに文字として取り込みます。')
    document=Note.fromText(result.text,result.name)
    checkImportedDocument(document)
  }
  if(warnings.size&&!await confirmSafeImport(result.filename||result.name,warnings))return null
  return {document,copy:result.converted||warnings.size>0}
}
let reading=false
async function readImport(endpoint,request,filename=request.name||''){
  if(reading)throw Error('別のファイルを読み込み中です。')
  const importId=crypto.randomUUID(),controller=new AbortController(),{signal}=controller
  const kind=isExcel(filename)?'Excel':/\.pptx$/i.test(filename)?'PowerPoint':
    /\.docx$/i.test(filename)?'Word':request.mode==='website'?'ウェブサイト':'ファイル'
  let submitted=false
  const cancel=()=>{
    controller.abort()
    if(submitted)api('import-cancel',{importId}).catch(()=>{})
  }
  const cancelled=new Promise((_,reject)=>signal.onabort=()=>reject(signal.reason))
  async function read(){
    const payload=typeof request==='function'?await request(signal):request
    signal.throwIfAborted()
    submitted=true
    const result=await api(endpoint,{...payload,importId})
    // 中止が変換完了とすれ違った場合も、外部タブや履歴の仮登録を残さない。
    if(signal.aborted&&endpoint==='external-open'){
      if(result.ticket)api('external-remember',{ticket:result.ticket,cancel:true}).catch(()=>{})
      if(result.id)api('external-close',{id:result.id}).catch(()=>{})
    }
    signal.throwIfAborted()
    return result
  }
  reading=true;fileBusy++
  notice(kind+'を読み取り中…',false,cancel)
  try{return await Promise.race([read(),cancelled])}
  finally{
    reading=false;fileBusy--
    if(cancelImport.onclick===cancel)notice('')
  }
}
function importPage() {
  const parent=tree.parent
  showImport({convert:payload=>readImport('import',payload),commit:async result=>{
    const opened=await openDocument(result)
    if(opened)await navigate(()=>newPage(parent,{document:opened.document,assets:result.assets||{}},false),true)
  }})
}
async function openExternal(file,handle,previousId,received){
  if(closing||restoring)throw Error('起動または終了処理中です。')
  checkCapacity();fileBusy++
  let result
  try{
    result=received||await readImport('external-open',async signal=>{
      const request=file?{...await filePayload(file,signal),previous:previousId}:previousId?{recent:previousId}:{queued:true}
      return {...request,chooseSheets:true}
    },file?.name||recentFiles.get(previousId)?.filename||'')
    if(result.sheetNames){
      const ticket=result.ticket
      const sheets=await chooseSheets(result.filename,result.sheetNames)
      if(!sheets){await api('external-remember',{ticket,cancel:true});notice('');return}
      try{result=await readImport('external-open',{excelTicket:ticket,sheets},result.filename)}
      catch(error){await api('external-remember',{ticket,cancel:true}).catch(()=>{});throw error}
    }
    if(result.code){
      notice('')
      await shared.join(result.code)
      return
    }
    if(!result.name){notice('');return}
    const opened=await openDocument(result)
    if(!opened){
      api('external-remember',{ticket:result.ticket,cancel:true}).catch(()=>{})
      notice('');return
    }
    // 履歴の書込みと外部Markdownの表示を並行する。
    const deferred=result.kind==='markdown'&&!opened.copy&&!file
    const keep=preferences.keepHistory!==false
    const remember=api('external-remember',{ticket:result.ticket,cancel:!keep}).catch(()=>({}))
    const recentId=deferred?null:(await remember).recentId
    await navigate(async()=>{
      checkCapacity()
      const {document,copy}=opened
      if(recentId)recentFiles.set(recentId,{filename:result.filename,dropped:!!file,handle})
      if(copy){
        await newPage(tree.parent,{document,assets:result.assets||{}},false,true,recentId)
        notice('新しいページに変換しました。Ctrl+Sで保管庫に保存できます。元ファイルは変更しません。')
        return
      }
      const {id,filename,revision}=result
      const tab={id,revision,recentId,change:0,committed:0,metadata:result.metadata||{},autoSave:false,
        external:{filename,dropped:!!file,handle}}
      const previous=tabs.get(current)
      if(previous&&!previous.loading)leavePage(previous)
      openSequence++
      Note.openTab(id,{document,assets:result.assets||{},revision})
      tabs.set(id,tab);current=id;loadingState();rememberPage(id);renderPages();updateState(tab);rememberTabs()
      const hint=file&&!handle?'保存時に元ファイルを選び直してください。':'保存すると元ファイルを上書きします。'
      notice(filename+' を開きました。'+hint)
    },true)
    const key=(await remember).recentId
    if(!keep||preferences.keepHistory===false)return
    if(!key)notice('ファイルを開きましたが、履歴を保存できませんでした。')
    else if(deferred){
      const tab=tabs.get(result.id)
      if(tab)tab.recentId=key
      recentFiles.set(key,{filename:result.filename,dropped:false})
      if(tab&&current===result.id)rememberPage(result.id)
      else{
        const ids=(preferences.recentPages||[]).filter(id=>id!==key)
        ids.splice(current?1:0,0,key)
        updateRecents(ids.slice(0,50),key)
        renderRecent()
      }
    }
  }catch(error){
    if(error.name==='AbortError')return false
    throw error
  }finally{
    fileBusy--
    if(result?.id&&!tabs.has(result.id))api('external-close',{id:result.id}).catch(()=>{})
  }
}
acceptFiles(openExternal,report)
async function finishExternal(tab){
  if(tab.pending)await tab.pending.catch(()=>{})
  if(!autosave.dirty(tab))return true
  const choice=await confirmExternal(tab.external.filename)
  if(choice==='save')await autosave.flush(tab)
  return choice==='save'||choice==='discard'
}
async function duplicatePage(){
  if(tabs.get(current)?.protected){
    if(!confirm('保護された内容を暗号化されていない新しいページへ複製しますか？'))return
  }else if(preferences.confirmDuplicate&&!confirm('このページのコピーを個人ページに作成しますか？'))return
  return newPage(tree?.pageParent(current),Note.duplicateSnapshotFor(current))
}
async function protect() {
  const original=tabs.get(current);checkCapacity()
  if(original.temporary)return
  if(original.pending)try{await original.pending}catch{}
  const value=Note.snapshotFor(original.id),change=original.change
  const page=await api('create',{document:value.document,assets:value.assets})
  // 応答を待つ間の追加編集を、保存済みと取り違えない。
  if(!original.external&&!original.shared&&original.change===change) { original.committed=change;original.error=null }
  await refreshPages();await openPage(page.id)
  byId('status').textContent='別ページに保存済み';notice('別ページに保存しました。元のタブと、保存中に追加した編集も残しています。')
}
async function publishPage(id=current,copyLink=false){
  if(importBusy||fileBusy||closing||restoring||tabs.get(id)?.temporary)return
  if(id!==current)await openPage(id)
  if(current!==id)return
  if(preferences.confirmPublish&&!confirm('このページを共有するためのコピーを作成しますか？'))return
  checkCapacity()
  await publishSnapshot(tabs.get(id),api,(doc,assets)=>shared.publish(doc,assets,copyLink))
}
Note.canSaveTemplate=()=>{
  const tab=tabs.get(current)
  return !!tab&&!tab.temporary&&!tab.external&&!tab.shared&&!tab.protected&&!tab.loading&&!tab.transient&&!tab.deleting
}
function templates(save=false){
  const tab=tabs.get(current)
  if(save&&(!Note.canSaveTemplate()||ownsDiagram(current)))throw Error('通常の個人ページを開き、図の編集を終了してください。')
  const source=save?{id:tab.id,title:titleFor(tab.id),flush:async()=>{
    if(tab!==tabs.get(current)||!Note.canSaveTemplate()||ownsDiagram(tab.id))throw Error('ページを開き直してください。')
    await autosave.flush(tab)
    return tab.revision
  }}:null
  showTemplates({api,source,notice,create:snapshot=>navigate(()=>newPage(tree.parent,snapshot,false),true)})
}
addEventListener('potion-action',event=>{
  if(event.detail==='save'&&tabs.get(current)?.recovery){byId('restore-copy').click();return}
  if(Note.temporaryPage()&&(typeof event.detail==='object'||['save','saveAs','duplicate','password','template-save','publish'].includes(event.detail))){
    notice('一時ページは保存されません。残したい内容は個人ページにコピーしてください。')
    return
  }
  if(event.detail==='template-save'){try{templates(true)}catch(error){notice(error.message)}return}
  if(event.detail==='publish'){publishPage().catch(error=>notice(error.message));return}
  if(event.detail==='save'&&tabs.get(current)?.shared&&!tabs.get(current).shared.editing)return
  const actions={password:()=>setPassword(),print:()=>exportPage('print'),save:async()=>{await autosave.flush(tabs.get(current));notice('')},new:()=>navigate(newPage),open:importPage,saveAs:()=>exportPage(),duplicate:()=>navigate(duplicatePage),copy:()=>Note.copy('markdown',true),force:showForce,restart:requestRestart,exit:()=>api('exit').then(heartbeat)}
  const action=event.detail;Promise.resolve().then(typeof action==='object'?()=>exportPage(action.format):actions[action]||(()=>{})).catch(report)
})
byId('new-tab').onclick=()=>navigate(newPage)
byId('protect').onclick=()=>protect().catch(report)
byId('retry').onclick=()=>autosave.flush(tabs.get(current)).then(()=>notice('')).catch(report)
for(const target of ['folder','file'])byId('open-export-'+target).onclick=async()=>{const button=byId('open-export-'+target);button.disabled=true;try{await api('open-export',{exportId:lastExport,target})}catch(error){report(error)}finally{button.disabled=false}}
byId('settings').onclick=()=>showSettings({read:()=>({...preferences}),api,preview:previewAppearance,exported:showExport,restart:requestRestart,
  pages:()=>pages,templates:()=>templates(),save:async patch=>{
    if(!preferencesReady)throw Error('既存の設定を読み込めないため上書きできません。')
    await flushPreferences()
    const result=await api('preferences',{patch})
    const saved=Object.fromEntries(Object.keys(patch).map(key=>[key,result[key]]))
    Object.assign(preferences,saved)
    applySettings(preferences)
    settingsUpdates.postMessage(saved)
  }}).catch(report)
matchMedia('(prefers-color-scheme: dark)').addEventListener('change',()=>applyAppearance(preferences))
byId('tabs').addEventListener('keydown',event=>{
  const keys=[...tabs.keys()],index=keys.indexOf(current)
  if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)||
    (document.body.classList.contains('vertical-tabs')&&['ArrowUp','ArrowDown'].includes(event.key))){
    event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?keys.length-1:(index+(['ArrowRight','ArrowDown'].includes(event.key)?1:-1)+keys.length)%keys.length
    navigate(()=>{activate(keys[next]);byId('tab-'+keys[next])?.focus()})
  }
})
// ネイティブ側で受け取ったキーには isComposing が付かないため、変換中は両方の経路を止める。
let composing=false
window.addEventListener('compositionstart',()=>{composing=true},true)
window.addEventListener('compositionend',()=>{composing=false},true)
window.addEventListener('blur',()=>{composing=false})
function closeCurrentTab(){
  if(current&&!composing&&!document.querySelector('dialog[open]'))requestClose(current)
}
// 従来のCtrl+Alt+WとCtrl+Wをタブの×と同じ処理に通す。
window.addEventListener('keydown',event=>{
  if(!event.ctrlKey||event.metaKey||event.shiftKey||event.key.toLowerCase()!=='w')return
  event.preventDefault()
  event.stopPropagation()
  if(!event.repeat&&!event.isComposing&&event.keyCode!==229)closeCurrentTab()
},true)
document.addEventListener('keydown',event=>{
  if(closing||event.target.closest?.('dialog[open]')||event.isComposing||window.noteEditor.view.composing)return
  if(event.ctrlKey && event.key==='Tab'){
    event.preventDefault();const keys=[...tabs.keys()],index=keys.indexOf(current)
    navigate(()=>activate(keys[(index+(event.shiftKey?-1:1)+keys.length)%keys.length]))
  }
})
const forceDialog=byId('force-dialog')
let forceRequest=null,discardWindow=false
function showForce(){
  if(closing||!active)return
  const tab=tabs.get(current)
  byId('rescue-info').textContent=''
  forceDialog.querySelector('[data-force="tab"]').disabled=!tab||tab.loading
  byId('rescue').disabled=!tab||tab.loading||!!tab.temporary
  forceDialog.showModal()
}
byId('connection-force').onclick=byId('notice-force').onclick=showForce
byId('force-cancel').onclick=()=>forceDialog.close()
forceDialog.onkeydown=event=>event.stopPropagation()
byId('rescue').onclick=()=>{
  const tab=tabs.get(current),info=byId('rescue-info')
  if(!tab||tab.loading||tab.temporary)return
  if(tab.protected&&!confirm('保護ページの内容を暗号化されていないファイルに退避しますか？'))return
  try{
    const snapshot=Note.snapshotFor(tab.id)
    if(snapshot.composing)throw Error('文字の変換を確定してください。')
    const {document:doc,assets}=snapshot
    const blob=new Blob([JSON.stringify({format:'potion',version:1,document:doc,assets})],{type:'application/json'})
    const link=document.createElement('a')
    link.download='Potion-'+Date.now()+'.potion.json'
    link.href=URL.createObjectURL(blob)
    try{link.click()}finally{setTimeout(()=>URL.revokeObjectURL(link.href),60000)}
    info.textContent='ダウンロードの完了を確認してください。退避ファイルは「開く」で読み込めます。参照画像は元のファイルが必要です。'
  }catch(error){info.textContent=error.message}
}
function checkForce(){
  if(closing||!active||restoring||fileBusy||importBusy||windows?.busy||tree?.busy||sharingBusy()||diagramPending()||
    window.noteEditor?.view.composing||closingTabs.size||[...tabs.values()].some(t=>t.pending||t.loading||t.moving||t.deleting))
    throw Error('保存中の処理や入力、図の編集を終えてから実行してください。')
}
async function discardTab(tab){
  if(!tab||current!==tab.id)return
  checkForce()
  if(tab.shared){
    clearTimeout(tab.timer)
    await sharedControls.finish(tab,true)
  }
  if(tab.protected){
    clearTimeout(tab.timer)
    Note.setTabsEditable([tab.id],false)
    try{await api('lock',{id:tab.id})}
    catch(error){Note.setTabsEditable([tab.id],true);autosave.schedule(tab);throw error}
    forgetProtectedTitle(tab.id)
  }
  if(tab.external)api('external-close',{id:tab.id}).catch(()=>{})
  tabs.delete(tab.id);autosave.forget(tab);Note.closeTab(tab.id);titleCache.delete(tab.id)
  if(!tab.revision)pages=pages.filter(p=>p.id!==tab.id)
  current=null
  const next=tabs.keys().next().value
  if(next)activate(next)
  else await newPage()
  rememberTabs();renderTabs();renderPages();notice('')
  if(tab.revision&&!tab.external)refreshPages().catch(report)
}
function closeWithoutSaving(){
  discardWindow=true;active=false;closing=true
  for(const tab of tabs.values())clearTimeout(tab.timer)
  window.noteEditor?.setEditable(false,false)
  byId('status').textContent='保存せずに終了'
  byId('connection-warning').hidden=true
  byId('workspace').inert=true
  notice('このウィンドウを閉じてください。')
  closeScreen()
}
async function forceAction(button){
  checkForce()
  const action=button.dataset.force,tab=tabs.get(current)
  const scope=action==='tab'?'今のタブ':'このウィンドウの全タブ'
  if(!confirm(scope+'の未保存の変更を破棄します。\n「'+button.textContent+'」を実行しますか？'))return
  forceDialog.close()
  if(action==='tab')return navigate(()=>discardTab(tab))
  if(action==='window')return closeWithoutSaving()
  // 破棄の許可は、この画面で確認した編集と今回の終了要求だけに限定する。
  const changes=new Map([...tabs.values()].map(t=>[t,t.change]))
  for(const tab of changes.keys())clearTimeout(tab.timer)
  forceRequest=api(action).then(({exit})=>({exit,changes})).catch(()=>null)
  if(!await forceRequest){
    forceRequest=null
    for(const tab of tabs.values())autosave.schedule(tab)
    throw Error('本体に要求を送れません。編集内容は残っています。必要なタブを退避し、本体が停止している場合はPotion.exeを起動してください。')
  }
  await heartbeat()
  // 受付後に確認通信が途絶えても、自動保存は止めたままにしない。
  if(!closing)for(const tab of tabs.values())autosave.schedule(tab)
}
for(const button of forceDialog.querySelectorAll('[data-force]'))button.onclick=()=>forceAction(button).catch(error=>{
  if(forceDialog.open)byId('rescue-info').textContent=error.message
  else report(error)
})
addEventListener('beforeunload',event=>{if(!discardWindow&&hasUnsaved()){event.preventDefault();event.returnValue=''}})
addEventListener('pagehide',()=>{
  if(nativeHost&&!active)return
  active=false
  const body={token,client,drafts:[]};let size=0
  for(const tab of [...tabs.values(),...closingTabs.values()])if(!discardWindow&&!tab.temporary&&!tab.loading&&!tab.discarded&&autosave.dirty(tab)){
    const value={...Note.snapshotFor(tab.id),id:tab.shared?.id||tab.id,revision:tab.revision};delete value.composing
    const length=new Blob([JSON.stringify(value)]).size
    if(size+length<54000){body.drafts.push(value);size+=length}
  }
  navigator.sendBeacon('/api/leave',new Blob([JSON.stringify(body)],{type:'application/json'}))
})
const connectionWarning=byId('connection-warning')
const failureLimit=3
let exitRequest=null,heartbeatBusy=false,failedPings=0
async function requestRestart(){
  const button=byId('restart')
  if(button.disabled||closing||!active)return
  button.disabled=true
  try{
    await api('restart')
    await heartbeat()
  }catch(error){
    const help='再起動を確認できません。未保存の内容を控え、通知領域の「再起動」を試してください。本体が停止している場合はPotionを起動してください。'
    if(connectionWarning.hidden)notice(help,true)
    else byId('restart-help').textContent=help
  }finally{button.disabled=false}
}
byId('restart').onclick=requestRestart
byId('reconnect').onclick=heartbeat
function canOpenIncoming(){
  return active&&!closing&&!restoring&&!detachedWindow&&!fileBusy&&!importBusy&&current&&
    !window.noteEditor.view.composing&&!document.querySelector('dialog:modal')
}
// 生存確認の周期を待たず、起動要求が届いた時点で通知を受ける。
async function watchIncoming(){
  if(detachedWindow||!active)return
  let delay=0
  try{
    const response=await fetch('/api/incoming',{headers:{'X-Potion-Token':token},signal:AbortSignal.timeout(12000)})
    if(!response.ok)throw Error()
    const result=await response.json()
    if(result.busy)delay=3000
    if(result.pending){
      if(canOpenIncoming())await openExternal().catch(report)
      delay=250
    }
  }catch{delay=3000}
  if(active)setTimeout(watchIncoming,delay)
}
// ネイティブの×・Alt+F4でも、画面を破棄する前に保存と共有ロックの解放を確認する。
async function closeScreen(){
  if(!nativeHost){window.close();return}
  active=false
  if(!exitRequest){
    try{await api('leave',{token,drafts:[]})}
    catch(error){if(!discardWindow){active=true;throw error}}
  }
  nativeHost.postMessage('closed')
}
async function finishWindow(request,force){
  if(diagramPending()){focusDiagram();throw Error('図の編集を閉じてから終了してください。')}
  if(fileBusy||importBusy||windows?.busy||sharingBusy()||window.noteEditor.view.composing)throw Error('入力や取込を終えてから終了してください。')
  closing=true;await navigation;window.noteEditor.setEditable(false,false)
  if(force){
    if(closingTabs.size||[...tabs.values()].some(t=>t.pending||t.loading||t.change!==request.changes.get(t)))
      throw Error('確認後に編集や保存状態が変わりました。もう一度操作してください。')
    for(const tab of tabs.values())clearTimeout(tab.timer)
  }else for(const tab of [...tabs.values(),...closingTabs.values()])if(!tab.loading&&!tab.temporary){
    if(tab.external){
      if(!await finishExternal(tab))throw Error('終了をキャンセルしました。')
    }else await autosave.flush(tab)
  }
  await deleteTail;await mutationTail;await creationTail;await tree.settled()
  if(force)await flushPreferences().catch(()=>{})
  else await flushPreferences()
}
function resumeWindow(error){
  const state=tabs.get(current)?.shared
  closing=false;window.noteEditor.setEditable(!Note.recoveryPage()&&(!state||state.editing&&!state.releasing),false);exitRequest=null
  for(const tab of tabs.values())autosave.schedule(tab)
  report(error)
}
if(nativeHost)nativeHost.addEventListener('message',async({data})=>{
  if(data?.type!=='request-close'||closing||!active||exitRequest||document.querySelector('dialog[open]'))return
  if(restoring||!current){if(!hasUnsaved())await closeScreen().catch(report);return}
  try{await finishWindow(null,false);await closeScreen()}
  catch(error){resumeWindow(error)}
})
async function heartbeat() {
  if(!active||heartbeatBusy)return
  heartbeatBusy=true
  try {
    let result
    try { result=await api('ping') }
    catch {
      if(++failedPings===failureLimit)connectionWarning.hidden=false
      return
    }
    if(!active)return
    // 接続が戻っても保存済みとは限らない。保存状態とほかの通知は変更しない。
    failedPings=0
    connectionWarning.hidden=true
    byId('restart-help').textContent=''
    byId('version').title=result.update&&preferences.updateNotice!==false?`Potion ${result.update} を利用できます。「Potion について」から再起動できます。`:''
    document.querySelector('.settings-hub')?.dispatchEvent(new CustomEvent('update-version',{detail:result.update}))
    if(result.external&&!result.exit&&canOpenIncoming()){
      openExternal().catch(report)
    }
    if(result.exit && !closing && exitRequest!==result.exit){
      exitRequest=result.exit
      try {
        const request=await forceRequest
        forceRequest=null
        const force=request?.exit===result.exit
        await finishWindow(request,force)
        await api('exit-ready',{request:exitRequest})
        if(force){closeWithoutSaving();return}
        for(const tab of tabs.values())if(tab.external&&autosave.dirty(tab)){tab.discarded=true;tab.committed=tab.change}
        const status=result.restart?'再起動を待っています':'終了しました'
        byId('status').textContent=status;notice(status+'。このウィンドウは閉じてかまいません。')
        active=false;await closeScreen()
      } catch(error){
        await api('exit-ready',{request:exitRequest,cancel:true}).catch(()=>{})
        resumeWindow(error)
      }
    }
  } catch(error){report(error)}
  finally{heartbeatBusy=false}
}
addEventListener('pageshow',()=>{active=true;heartbeat()});setInterval(heartbeat,3000)
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')heartbeat()})
async function deletePage(node,automatic=false){
  if(deletingIds.has(node.id))return
  if(tree.descendants(node.id).some(id=>tabs.get(id)?.moving))throw Error('タブの移動が完了してから削除してください。')
  const affected=tree.descendants(node.id),name=node.kind==='folder'?node.name:titleFor(node.id)
  if(affected.some(ownsDiagram))throw Error('図の編集を閉じてから削除してください。')
  if(!automatic&&!confirm(`「${name}」を削除しますか？${node.kind==='folder'?'配下のページも削除されます。':''}`))return
  const previous=current,affectedTabs=[...tabs.values()].filter(t=>affected.includes(t.id))
  for(const id of affected)deletingIds.add(id)
  for(const tab of affectedTabs)tab.deleting=true
  Note.setTabsEditable(affectedTabs.map(t=>t.id),false);tree.hide(affected);fileBusy++
  if(affected.includes(current)){current=null;const next=[...tabs.values()].find(t=>!t.deleting);if(next)activate(next.id);else await newPage(null)}
  renderTabs();renderRecent()
  const run=async()=>{
    let deleted=false
    try{
      for(const tab of affectedTabs)if(!tab.loading&&!tab.transient)await autosave.flush(tab)
      await creationTail;await tree.settled()
      const unsaved=affectedTabs.length===1&&affectedTabs[0].transient&&!affectedTabs[0].revision
      const result=unsaved?{deleted:affected}:await enqueueMutation(async()=>{const plan=await api('delete-plan',{id:node.id});if(plan.nodes.some(id=>!affected.includes(id)))throw Error('削除対象が変更されました。もう一度確認してください。');return api('delete',plan)})
      deleted=true
      for(const id of result.deleted){const tab=tabs.get(id);if(tab){autosave.forget(tab);tabs.delete(id);Note.closeTab(id)}}
      for(const id of result.deleted)titleCache.delete(id)
      pages=pages.filter(p=>!result.deleted.includes(p.id))
      updateRecents((preferences.recentPages||[]).filter(id=>!result.deleted.includes(id)))
      for(const id of result.deleted)if(preferences.favorites?.includes(id))await actions.remove(id)
      await refreshPages();rememberTabs()
    }catch(error){if(deleted){report(Error('削除は完了しましたが一覧を更新できません。'+error.message));return}for(const tab of affectedTabs)tab.deleting=false;Note.setTabsEditable(affectedTabs.map(t=>t.id),true);if(tabs.has(previous))activate(previous);report(Error('削除できなかったため表示を戻しました。'+error.message))}
    finally{for(const id of affected)deletingIds.delete(id);tree.show(affected);fileBusy--;renderTabs();renderPages()}
  };deleteTail=deleteTail.catch(()=>{}).then(run)
}
async function start(){
  window.noteEditor.setEditable(false)
  let settingsError
  const incoming=launchParams.get('open')==='1'?readImport('external-open',{queued:true,chooseSheets:true}).catch(error=>({error})):null
  const listing=api('list',{brief:true})
  try{preferences=await api('preferences')}catch(error){preferencesReady=false;settingsError=error}
  applyAppearance(preferences)
  opening.play()
  if(preferences.keepHistory!==false&&preferences.recentPages?.some(key=>key.startsWith('file:'))){
    try{
      const files=await api('external-recent')
      for(const key of preferences.recentPages)if(key.startsWith('file:')&&files[key])recentFiles.set(key,files[key])
    }catch{notice('外部ファイルの履歴を読み込めませんでした。')}
  }
  sidebar=initSidebar(preferences,queuePreferences)
  applySettings(preferences)
  tree=createTree({api,pages:()=>pages,current:()=>current,title:titleFor,openPage:id=>requestOpen(id),publishPage,protection:(id,action)=>navigate(()=>pageProtection(id,action)),createPage:parent=>navigate(()=>newPage(parent)),deletePage:node=>navigate(()=>deletePage(node)),preferences,savePreferences:queuePreferences,report})
  shared=initShared({api,notice,current:()=>current,open:openShared,folder:()=>tree.rootFolder(),newPage:()=>navigate(newPage),temporary:()=>navigate(newTemporaryPage),changed:()=>actions?.render(),
    preferences,savePreferences:queuePreferences,removed:closeRemoved,renamed:reloadRenamed,link:code=>copyCode('potion://open/'+code)})
  actions=pageActions({api,preferences,savePreferences:queuePreferences,shared,active:()=>tabs.get(current),
    open:requestOpen,openShared,publish:publishPage,flush:tab=>autosave.flush(tab),report:error=>notice(error.message),
    personal:id=>{
      const page=pages.find(p=>p.id===id)
      if(page&&!page.invalid&&!deletingIds.has(id))return {title:titleFor(id),icon:page.icon}
    }})
  refreshSearch=initPageSearch({pages:()=>pages,preferences,recentFiles,open:requestOpen,reopen:id=>reopenFile(id).catch(report),titleFor,path:id=>tree.path(id),shared})
  const info=await listing;pages=info.pages;root=info.root;byId('version').textContent=info.version;renderPages()
  const startupSequence=openSequence;restoring=false
  const listingTree=tree.refresh()
  const startup=preferences.restoreTabs===false?preferences.startupPages:preferences.tabs
  const restore=(detachedWindow?[]:startup||[]).filter(id=>pages.some(p=>p.id===id&&!p.invalid))
  const selected=preferences.restoreTabs===false?restore[0]:preferences.activeTab
  restoring=false
  const initial=restore.includes(selected)?selected:restore[0]||pages.find(p=>!p.invalid)?.id
  // 一覧を表示した直後から、クリックされたページを通常の読込みキューへ入れる。
  windows=tabWindows({client,token,launch,tabs,current:()=>current,flush:tab=>autosave.flush(tab),empty:isEmptyPage,open:id=>openPage(id),create:()=>newPage(null),close:id=>closeTab(id,true),freeze:(id,locked)=>Note.setTabsEditable([id],!locked),report,notice,render:renderTabs,
    closeTabs,reorder(id,target,after){reorderTab(id,target,after);rememberTabs()}})
  if(incoming){
    const result=await incoming
    if(result.error){if(result.error.name!=='AbortError')settingsError=result.error}
    else await openExternal(null,null,null,result).catch(error=>{settingsError=error})
    await navigation
  }
  await listingTree;renderPages()
  if(detachedWindow){await newPage(null);windows.start()}
  else if(openSequence===startupSequence)await navigate(async()=>{
    const candidates=[...new Set([initial,...restore,...pages.filter(p=>!p.invalid&&!p.protected).map(p=>p.id)])].filter(Boolean)
    for(const id of candidates){if(await openPage(id,false,true))break}
    if(!current)await newPage()
  });else await navigation
  rememberTabs();if(current)updateState(tabs.get(current))
  if(launching&&nativeHost)nativeHost.postMessage('editor-ready')
  heartbeat()
  watchIncoming()
  if(settingsError)notice('画面設定は読み込めませんでした。元の設定ファイルは残しています。')
  // 選択ページを先に読み込んでも、左側のタブを保存した順に戻す。
  const firstIndex=restore.indexOf(initial)
  for(const [index,id] of restore.entries())if(!tabs.has(id)&&tabs.size<100&&!pages.find(p=>p.id===id)?.protected){
    await navigation
    try{await openPage(id,true,true,index<firstIndex?initial:null)}catch(error){report(error)}
  }
  for(const page of [...pages]){
    if(!active)break
    await navigation
    try{
      const summary=await api('page-summary',{id:page.id})
      const existing=pages.find(p=>p.id===page.id)
      if(existing&&!tabs.has(page.id))Object.assign(existing,summary,{pending:false})
      renderPages()
    }catch{}
  }
  api('recoveries').then(renderRecoveries).catch(report)
}
initWindowBar(api,flushPreferences,report,closeCurrentTab)
start().catch(error=>{
  opening.stop()
  if(launching&&nativeHost)nativeHost.postMessage('editor-ready')
  byId('status').textContent='開けません';report(error)
})
