import './editor.js'
import {showSettings,applyAppearance} from './settings.js'
import {Autosave,saveTransport} from './autosave.js'
import {initSidebar} from './sidebar.js'
import {showImport} from './transfer.js'
import {createTree} from './tree.js'
import {icon,iconButton,setupIcons,setupFormatTooltips} from './icons.js'

const byId=id=>document.getElementById(id)
setupIcons();setupFormatTooltips()
const token=location.hash.slice(1)||sessionStorage.getItem('potion-token')
if(token) sessionStorage.setItem('potion-token',token)
history.replaceState(null,'','/')
const client=crypto.randomUUID(), tabs=new Map()
let sidebar,creationTail=Promise.resolve(),openSequence=0,deleting=false
let lastExport=null
let tree,current=null,pages=[],root='',active=true,closing=false,restoring=true,importBusy=0,navigation=Promise.resolve()
let preferences={recentEmoji:[],sidebarPinned:true,sidebarWidth:236,tabs:[],activeTab:'',dark:false}, preferencesReady=true
let preferenceTimer,preferenceTail=Promise.resolve(),preferencePatch={}

async function api(name,data={}) {
  const response=await fetch('/api/'+name,{method:'POST',headers:{'X-Potion-Token':token||'','Content-Type':'application/json'},
    body:JSON.stringify({...data,client}),signal:AbortSignal.timeout(['image-reference','export'].includes(name)||(name==='settings'&&data.action==='export')?130000:name==='import'?60000:30000)})
  const result=await response.json()
  if(!response.ok) throw Error(result.error||'処理を完了できませんでした。')
  return result
}
function notice(text,error=false) {
  byId('export-actions').hidden=true
  byId('notice').hidden=!text; byId('notice-text').textContent=text
  byId('notice').setAttribute('role',error?'alert':'status')
  byId('protect').hidden=!error||!current; byId('retry').hidden=!error||!current
}
function report(error) { notice(error.message,true) }
function updateState(tab) {
  renderTabs()
  if(tab.id!==current) return
  const text=tab.error?'保存できていません':tab.saving?'保存中…':autosave.dirty(tab)?'未保存の変更':'保存済み'
  byId('status').textContent=restoring?'読み込み中…':text
  if(tab.error) notice(tab.error.message+' 編集内容は残っています。再試行するか、別ページに保護してください。',true)
}
const autosave=new Autosave(id=>Note.snapshotFor(id),saveTransport(token,client),updateState)
function hasUnsaved() { return [...tabs.values()].some(tab=>autosave.dirty(tab)||tab.pending)||importBusy>0||!!document.querySelector('.diagram-dialog[data-dirty="true"]') }

function applySettings(value) {
  applyAppearance(value);sidebar?.apply(value);renderRecent()
  autosave.idle=value.saveIdle||1500;autosave.interval=value.saveInterval||10000
  for(const tab of tabs.values())autosave.schedule(tab)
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
function rememberTabs() { if(!restoring)queuePreferences({tabs:[...tabs.keys()],activeTab:current||''}) }
function titleFor(id) {
  const raw=key=>Note.tabInfo(key).title||pages.find(p=>p.id===key)?.title||'無題'
  if(raw(id)!=='無題')return raw(id)
  const used=new Set(pages.map(p=>raw(p.id)));let n=1
  for(const page of pages.filter(p=>raw(p.id)==='無題')){while(used.has('無題'+n))n++;if(page.id===id)return '無題'+n;used.add('無題'+n++)}
  while(used.has('無題'+n))n++;return '無題'+n
}
Note.displayTitle=()=>current?titleFor(current):null
Note.pageMetadata=()=>tabs.get(current)?.metadata||{}
function renderTabs() {
  const list=byId('tabs'); list.replaceChildren()
  for(const tab of tabs.values()) {
    const item=document.createElement('div'); item.className='document-tab'; item.dataset.id=tab.id
    const button=document.createElement('button'); button.className='tab-select'; button.setAttribute('role','tab')
    button.id='tab-'+tab.id; button.setAttribute('aria-controls','paper'); button.setAttribute('aria-selected',String(tab.id===current))
    button.tabIndex=tab.id===current?0:-1; button.title=titleFor(tab.id)
    const info=Note.tabInfo(tab.id)
    button.append(info.icon?document.createTextNode(info.icon+' '):icon('file'),document.createTextNode(titleFor(tab.id)))
    button.onclick=()=>navigate(()=>activate(tab.id))
    const state=document.createElement('span'); state.className='tab-state'
    state.textContent=tab.error?'!':tab.saving?'◌':autosave.dirty(tab)?'●':''
    state.title=tab.error?'保存に失敗':tab.saving?'保存中':autosave.dirty(tab)?'未保存の変更':''
    const close=document.createElement('button'); close.className='tab-close'; close.append(icon('close'));close.setAttribute('aria-label',titleFor(tab.id)+'のタブを閉じる')
    close.onclick=()=>navigate(()=>closeTab(tab.id)); item.onauxclick=e=>{if(e.button===1){e.preventDefault();navigate(()=>closeTab(tab.id))}}
    item.append(button,state,close);list.append(item)
  }
  byId('paper').setAttribute('aria-labelledby',current?'tab-'+current:'')
}
function rememberPage(id){queuePreferences({recentPages:[id,...(preferences.recentPages||[]).filter(key=>key!==id)].slice(0,50)});renderRecent()}
function renderRecent(){
  const list=byId('recent-pages');list.replaceChildren();const count=preferences.recentPageCount??5
  byId('recent-label').hidden=!count;list.hidden=!count
  for(const id of (preferences.recentPages||[]).filter(id=>pages.some(p=>p.id===id)).slice(0,count)){
    const button=document.createElement('button');button.className='page-row';button.dataset.id=id;button.append(icon('clock'),document.createTextNode(titleFor(id)));button.onclick=()=>requestOpen(id);list.append(button)
  }
}
Note.folderPath=()=>tree?.path(current)||[]
function renderPages() { tree?.render();renderRecent();Note.refreshOutline() }
async function refreshPages() {
  const info=await api('list',{brief:true});pages=[...info.pages,...pages.filter(p=>tabs.has(p.id)&&!info.pages.some(item=>item.id===p.id))];root=info.root
  byId('version').textContent=info.version;if(tree)await tree.refresh();renderPages()
  renderRecoveries(info)
}
function renderRecoveries(info){
  const recovery=byId('recovery');recovery.replaceChildren()
  for(const item of info.recovery||[]) {
    const button=document.createElement('button');button.className='recovery-row';button.textContent='保護データを復元 · '+item.title;button.disabled=!!item.invalid
    button.onclick=()=>navigate(async()=>{checkCapacity();const page=await api('restore',{id:item.id});await refreshPages();await openPage(page.id)})
    recovery.append(button)
  }
}
function checkCapacity() { if(tabs.size>=12) throw Error('タブは12枚までです。保存してタブを閉じてから開いてください。') }
function navigate(action,propagate=false) {
  if(closing||restoring||deleting) return
  navigation=navigation.catch(()=>{}).then(()=>{
    if(importBusy || window.noteEditor.view.composing) throw Error('画像の取込や文字の変換を終えてから切り替えてください。')
    return action()
  }).catch(error=>{report(error);if(propagate)throw error})
  return navigation
}
function requestOpen(id){
  if(closing||restoring||deleting)return
  if(importBusy||window.noteEditor.view.composing){report(Error('取込や文字の変換を終えてから切り替えてください。'));return}
  const task=openPage(id).catch(report)
  navigation=Promise.all([navigation.catch(()=>{}),task]).then(()=>{})
  return task
}
function activate(id) {
  openSequence++
  if(!tabs.has(id)||current===id) return
  const previous=tabs.get(current)
  if(previous) autosave.save(previous).catch(()=>{})
  Note.openTab(id);current=id
  renderPages();updateState(tabs.get(id));notice('')
  if(tabs.get(id).error) updateState(tabs.get(id))
  rememberPage(id);rememberTabs();byId('workspace').classList.remove('sidebar-open')
}
async function openPage(id,background=false) {
  const ticket=background?openSequence:++openSequence
  if(tabs.has(id)){if(!background)activate(id);return}
  checkCapacity()
  const page=await api('read',{id})
  if(!background&&ticket!==openSequence)return
  if(tabs.has(id)){if(!background)activate(id);return}
  checkCapacity()
  const previous=tabs.get(current);if(previous) autosave.save(previous).catch(()=>{})
  const previousId=current
  Note.openTab(id,page)
  tabs.set(id,{id,revision:page.revision,metadata:page.metadata||{},change:0,committed:0,dirtySince:0,error:null,pending:null,saving:false})
  if(background&&previousId){Note.openTab(previousId);renderTabs();rememberTabs();return}
  current=id;rememberPage(id);renderPages();updateState(tabs.get(id));notice('');rememberTabs()
  byId('workspace').classList.remove('sidebar-open')
  if(preferences.animations!==false&&!matchMedia('(prefers-reduced-motion: reduce)').matches) byId('paper').animate([{opacity:0,transform:'translateY(4px)'},{opacity:1,transform:'none'}],{duration:160,easing:'ease-out'})
}
async function newPage(parent=tree?.parent,snapshot=null) {
  openSequence++
  checkCapacity()
  const id=crypto.randomUUID().replaceAll('-',''),previous=tabs.get(current)
  if(previous)autosave.save(previous).catch(()=>{})
  const used=new Set(pages.map(p=>titleFor(p.id)));let suffix=1;while(used.has('無題'+suffix))suffix++
  const document=snapshot?structuredClone(snapshot.document):{type:'doc',content:[{type:'pageTitle',content:[{type:'text',text:'無題'+suffix}]},{type:'paragraph'}]}
  if(snapshot){const title=document.content[0];const base=title.content?.map(n=>n.text||'').join('')||'無題';let name=base+' のコピー',n=2;while(used.has(name))name=base+' のコピー '+n++;title.content=[{type:'text',text:name}]}
  Note.openTab(id,{document,assets:snapshot?.assets||{},previews:snapshot?.previews||{},revision:null})
  const tab={id,revision:null,metadata:{},change:1,committed:0,dirtySince:Date.now(),error:null,pending:null,saving:false}
  tabs.set(id,tab);current=id;pages.push({id,title:titleFor(id),parent});rememberPage(id);renderPages();updateState(tab);rememberTabs();window.noteEditor.commands.focus('start')
  tab.afterSave=()=>{
    if(tab.placing||tab.placed)return
    tab.placing=true
    creationTail=creationTail.catch(()=>{}).then(async()=>{await tree?.place(id,parent);tab.placed=true;await refreshPages()}).catch(report).finally(()=>{tab.placing=false})
  }
  autosave.save(tab).catch(report)
}
async function closeTab(id) {
  const tab=tabs.get(id);if(!tab)return
  // 最後のタブを閉じてもページは削除しない。空の作業タブを用意する。
  await autosave.flush(tab)
  if(tabs.size===1) await newPage()
  if(current===id) activate([...tabs.keys()].find(key=>key!==id))
  autosave.forget(tab);tabs.delete(id);Note.closeTab(id);rememberTabs();renderTabs();renderPages()
}
addEventListener('potion-change',()=>{
  const tab=tabs.get(current);if(!tab||!active)return
  autosave.changed(tab)
  const page=pages.find(p=>p.id===current);if(page){const oldIcon=page.icon;page.title=titleFor(current);page.icon=Note.tabInfo(current).icon;if(oldIcon!==page.icon)renderPages()}
  // 入力ごとの全文比較・画像のJSON化・一覧全体の作り直しは行わない。
  renderRecent();const row=byId('pages').querySelector(`[data-id="${current}"] .tree-label`);if(row)row.textContent=titleFor(current)
})
document.addEventListener('compositionend',()=>{const tab=tabs.get(current);if(tab)autosave.schedule(tab)})
Note.importImage=async uri=>{importBusy++;try{return await api('image',{uri})}finally{importBusy--}}
Note.referenceImage=async()=>{importBusy++;try{return await api('image-reference')}finally{importBusy--}}
Note.getRecentEmoji=()=>preferences.recentEmoji
Note.rememberEmoji=emoji=>queuePreferences({recentEmoji:[emoji,...preferences.recentEmoji.filter(value=>value!==emoji)].slice(0,24)})

async function exportPage(format='markdown') {
  const id=current;await autosave.flush(tabs.get(id))
  const result=await api('export',{id,format});if(result.cancelled)return;showExport(result)
  if(['file','folder'].includes(preferences.openExport))await api('open-export',{exportId:result.exportId,target:preferences.openExport})
}
function importPage(mode='markdown') {
  const parent=tree.parent
  showImport({mode,convert:payload=>api('import',payload),commit:async result=>{
    await navigate(async()=>{checkCapacity();const document=result.kind==='text'?Note.fromText(result.text,result.name):Note.fromMarkdown(result.text,result.name)
      const page=await api('create',{document,assets:{}});await tree.place(page.id,parent);await refreshPages();await openPage(page.id)},true)
  }})
}
async function duplicatePage(){return newPage(tree?.pageParent(current),Note.duplicateSnapshotFor(current))}
async function protect() {
  const original=tabs.get(current);checkCapacity()
  if(original.pending)try{await original.pending}catch{}
  const value=Note.snapshotFor(original.id),change=original.change
  const page=await api('create',{document:value.document,assets:value.assets})
  // 応答を待つ間の追加編集を、保存済みと取り違えない。
  if(original.change===change) { original.committed=change;original.error=null }
  await refreshPages();await openPage(page.id)
  byId('status').textContent='別ページに保存済み';notice('別ページに保存しました。元のタブと、保存中に追加した編集も残しています。')
}
addEventListener('potion-action',event=>{
  const actions={save:async()=>{await autosave.flush(tabs.get(current));notice('')},new:()=>navigate(newPage),open:()=>importPage(),saveAs:()=>exportPage(),duplicate:()=>navigate(duplicatePage),copy:()=>Note.copy('markdown',true),exit:()=>api('exit').then(heartbeat)}
  const action=event.detail;Promise.resolve().then(typeof action==='object'?()=>action.type==='import'?importPage(action.format):exportPage(action.format):actions[action]||(()=>{})).catch(report)
})
byId('new-page').onclick=()=>navigate(newPage);byId('new-tab').onclick=()=>navigate(newPage)
byId('search').oninput=renderPages;byId('protect').onclick=()=>protect().catch(report)
byId('retry').onclick=()=>autosave.flush(tabs.get(current)).then(()=>notice('')).catch(report)
for(const target of ['folder','file'])byId('open-export-'+target).onclick=async()=>{const button=byId('open-export-'+target);button.disabled=true;try{await api('open-export',{exportId:lastExport,target})}catch(error){report(error)}finally{button.disabled=false}}
byId('theme').onclick=async()=>{
 const theme=document.body.classList.contains('dark')?'light':'dark'
 queuePreferences({theme,dark:theme==='dark'})
 const apply=()=>applyAppearance(preferences)
 if(!document.startViewTransition||preferences.animations===false||matchMedia('(prefers-reduced-motion: reduce)').matches){apply();return}
 const transition=document.startViewTransition(apply)
 await transition.ready
 document.documentElement.animate({clipPath:['circle(0px at 0% 100%)',`circle(${Math.hypot(innerWidth,innerHeight)}px at 0% 100%)`]}, {duration:550,easing:'ease-out',pseudoElement:'::view-transition-new(root)'})
}
byId('settings').onclick=()=>showSettings({read:()=>({...preferences}),api,preview:value=>{applyAppearance(value);sidebar?.apply(value)},exported:showExport,save:async patch=>{if(!preferencesReady)throw Error('既存の設定を読み込めないため上書きできません。');await flushPreferences();const result=await api('preferences',{patch});Object.assign(preferences,result);applySettings(preferences)}}).catch(report)
matchMedia('(prefers-color-scheme: dark)').addEventListener('change',()=>applyAppearance(preferences))
byId('markdown-file').onchange=async event=>{
  const file=event.target.files[0];event.target.value='';if(!file)return
  await navigate(async()=>{
    checkCapacity();if(file.size>1024*1024)throw Error('Markdownは1MB以下にしてください。')
    const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
    const document=Note.fromMarkdown(text,file.name),page=await api('create',{document,assets:{}})
    await refreshPages();await openPage(page.id)
    notice('Markdownを新しいページに取り込みました。外部画像は読み込まず、HTMLは文字として残します。元ファイルは変更しません。')
  })
}
byId('tabs').addEventListener('keydown',event=>{
  const keys=[...tabs.keys()],index=keys.indexOf(current)
  if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){
    event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?keys.length-1:(index+(event.key==='ArrowRight'?1:-1)+keys.length)%keys.length
    navigate(()=>{activate(keys[next]);byId('tab-'+keys[next])?.focus()})
  }
})
document.addEventListener('keydown',event=>{
  if(event.isComposing||window.noteEditor.view.composing)return
  if(event.ctrlKey && event.altKey && event.key.toLowerCase()==='w'){event.preventDefault();navigate(()=>closeTab(current))}
  if(event.ctrlKey && event.key==='Tab'){
    event.preventDefault();const keys=[...tabs.keys()],index=keys.indexOf(current)
    navigate(()=>activate(keys[(index+(event.shiftKey?-1:1)+keys.length)%keys.length]))
  }
})
addEventListener('beforeunload',event=>{if(hasUnsaved()){event.preventDefault();event.returnValue=''}})
addEventListener('pagehide',()=>{
  active=false
  const body={token,client,drafts:[]};let size=0
  for(const tab of tabs.values())if(autosave.dirty(tab)){
    const value={...Note.snapshotFor(tab.id),id:tab.id,revision:tab.revision};delete value.composing
    const length=new Blob([JSON.stringify(value)]).size
    if(size+length<54000){body.drafts.push(value);size+=length}
  }
  navigator.sendBeacon('/api/leave',new Blob([JSON.stringify(body)],{type:'application/json'}))
})
let exitRequest=null,heartbeatBusy=false
async function heartbeat() {
  if(!active||heartbeatBusy)return
  heartbeatBusy=true
  try {
    const result=await api('ping')
    if(result.update){byId('version').title=`Potion ${result.update} を利用できます。終了してランチャーから起動してください。`}
    if(result.exit && exitRequest!==result.exit){
      exitRequest=result.exit
      try {
        if(document.querySelector('.diagram-dialog[data-dirty="true"]'))throw Error('編集中の図を確定するかキャンセルしてから終了してください。')
        if(importBusy||window.noteEditor.view.composing)throw Error('入力や取込を終えてから終了してください。')
        closing=true;await navigation;window.noteEditor.setEditable(false,false)
        for(const tab of tabs.values())await autosave.flush(tab)
        await creationTail;await flushPreferences();await api('exit-ready',{request:exitRequest})
        byId('status').textContent='終了しました';notice('保存して終了しました。このウィンドウは閉じてかまいません。')
        active=false;window.close()
      } catch(error){
        await api('exit-ready',{request:exitRequest,cancel:true}).catch(()=>{})
        closing=false;window.noteEditor.setEditable(true,false);exitRequest=null;report(error)
      }
    }
  } catch { byId('status').textContent='接続できません';notice('保存先との接続が切れています。編集内容を閉じずに再試行してください。',true) }
  finally{heartbeatBusy=false}
}
addEventListener('pageshow',()=>{active=true;heartbeat()});setInterval(heartbeat,3000)
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')heartbeat()})
async function deletePage(node){
  deleting=true
  try{
  const affected=tree.descendants(node.id)
  for(const id of affected)if(tabs.has(id))await autosave.flush(tabs.get(id))
  await creationTail
  const plan=await api('delete-plan',{id:node.id})
  const name=node.kind==='folder'?node.name:titleFor(node.id)
  if(!confirm(`「${name}」${node.kind==='folder'?'フォルダ':'ページ'}を本当に削除しますか？`))return
  if(node.kind==='folder'&&Object.keys(plan.pages).length&&!confirm(`「${name}」配下のページ${Object.keys(plan.pages).length}件もまとめて削除しますか？\nキャンセルすると削除を中止します。`))return
  const affectedTabs=[...tabs.values()].filter(tab=>plan.nodes.includes(tab.id))
  Note.setTabsEditable(affectedTabs.map(t=>t.id),false)
  try{
  for(const tab of affectedTabs)await autosave.flush(tab)
  // 確認後の追加編集はrevisionの再確認で保護する。
  const result=await api('delete',plan)
  for(const id of result.deleted)if(id!==current&&tabs.has(id)){autosave.forget(tabs.get(id));tabs.delete(id);Note.closeTab(id)}
  const survivors=[...tabs.keys()].filter(id=>!result.deleted.includes(id))
  if(result.deleted.includes(current)){
    if(survivors.length)activate(survivors[0]);else await newPage(null)
  }
  for(const id of result.deleted){const tab=tabs.get(id);if(tab){autosave.forget(tab);tabs.delete(id);Note.closeTab(id)}}
  pages=pages.filter(p=>!result.deleted.includes(p.id))
  queuePreferences({recentPages:(preferences.recentPages||[]).filter(id=>!result.deleted.includes(id))})
  rememberTabs();renderTabs();await refreshPages()
  }finally{Note.setTabsEditable(affectedTabs.map(t=>t.id),true)}
  }finally{deleting=false}
}
async function start(){
  window.noteEditor.setEditable(false)
  let settingsError
  const listing=api('list',{brief:true})
  try{preferences=await api('preferences')}catch(error){preferencesReady=false;settingsError=error}
  sidebar=initSidebar(preferences,queuePreferences)
  applySettings(preferences)
  tree=createTree({api,pages:()=>pages,current:()=>current,title:titleFor,openPage:id=>requestOpen(id),createPage:parent=>navigate(()=>newPage(parent)),deletePage:node=>navigate(()=>deletePage(node)),preferences,savePreferences:queuePreferences,report})
  const info=await listing;pages=info.pages;root=info.root;byId('version').textContent=info.version;renderPages()
  const startupSequence=openSequence;restoring=false
  await tree.refresh();renderPages()
  const restore=(preferences.restoreTabs===false?[]:preferences.tabs||[]).filter(id=>pages.some(p=>p.id===id&&!p.invalid)),selected=preferences.activeTab
  restoring=false
  const initial=restore.includes(selected)?selected:restore[0]||pages.find(p=>!p.invalid)?.id
  // 一覧を表示した直後から、クリックされたページを通常の読込みキューへ入れる。
  if(openSequence===startupSequence)await navigate(()=>initial?openPage(initial):newPage());else await navigation
  rememberTabs();if(current)updateState(tabs.get(current))
  if(settingsError)notice('画面設定は読み込めませんでした。元の設定ファイルは残しています。')
  for(const id of restore)if(!tabs.has(id)&&tabs.size<12){await navigation;try{await openPage(id,true)}catch(error){report(error)}}
  for(const page of [...pages]){
    if(!active)break
    await navigation
    try{const summary=await api('page-summary',{id:page.id});const existing=pages.find(p=>p.id===page.id);if(existing&&!tabs.has(page.id))Object.assign(existing,summary);renderPages()}catch{}
  }
  api('recoveries').then(renderRecoveries).catch(report)
}
start().catch(error=>{byId('status').textContent='開けません';report(error)})
