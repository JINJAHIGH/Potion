import {tabWindows} from './tab-windows.js'
import {diagramPending,ownsDiagram,focusDiagram} from './diagram-window.js'
import './editor.js'
import {showSettings,applyAppearance} from './settings.js'
import {Autosave,saveTransport} from './autosave.js'
import {initSidebar} from './sidebar.js'
import {showImport,filePayload,acceptFiles,saveExternal,confirmExternal,confirmSafeImport} from './transfer.js'
import {createTree} from './tree.js'
import {icon,iconButton,setupIcons,setupFormatTooltips} from './icons.js'

const byId=id=>document.getElementById(id)
const launchParams=new URLSearchParams(location.search),launch={id:launchParams.get('page'),source:launchParams.get('source'),nonce:launchParams.get('transfer')}
const detachedWindow=!!launch.nonce
setupIcons();setupFormatTooltips()
const token=location.hash.slice(1)||sessionStorage.getItem('potion-token')
if(token) sessionStorage.setItem('potion-token',token)
history.replaceState(null,'','/')
const client=crypto.randomUUID(), tabs=new Map(),closingTabs=new Map()
let windows;let sidebar,creationTail=Promise.resolve(),openSequence=0,deleting=false
let lastExport=null,fileBusy=0,deletingIds=new Set()
let tree,current=null,pages=[],root='',active=true,closing=false,restoring=true,importBusy=0,navigation=Promise.resolve()
let preferences={recentEmoji:[],sidebarPinned:true,sidebarWidth:236,tabs:[],activeTab:'',dark:false}, preferencesReady=true
let preferenceTimer,preferenceTail=Promise.resolve(),preferencePatch={}

async function api(name,data={}) {
  const response=await fetch('/api/'+name,{method:'POST',headers:{'X-Potion-Token':token||'','Content-Type':'application/json'},
    body:JSON.stringify({...data,client}),signal:AbortSignal.timeout(['image-reference','export','diagram-export','external-save','external-open'].includes(name)||(name==='settings'&&data.action==='export')?130000:name==='import'?60000:30000)})
  const result=await response.json()
  if(!response.ok) throw Object.assign(Error(result.error||'処理を完了できませんでした。'),{passwordRequired:result.passwordRequired})
  return result
}
function notice(text,error=false) {
  byId('export-actions').hidden=true
  byId('notice').hidden=!text; byId('notice-text').textContent=text
  byId('notice').setAttribute('role',error?'alert':'status')
  byId('notice-force').hidden=!error
  byId('protect').hidden=!error||!current; byId('retry').hidden=!error||!current
}
function report(error) { notice(error.message,true) }
function updateState(tab) {
  if(tab.error&&!tab.revision){pages=pages.filter(p=>p.id!==tab.id);renderPages()}
  renderTabs();renderUpdated()
  if(tab.id!==current) return
  byId('auto-save').checked=autosave.automatic(tab)
  byId('page-kind').textContent=tab.external?'元ファイル':'ページ'
  byId('save').title=tab.external?tab.external.filename+' を上書き (Ctrl+S)':'保存 (Ctrl+S)'
  const text=tab.transient?'未入力':tab.error?'保存できていません':tab.saving?'保存中…':autosave.dirty(tab)?'未保存の変更':'保存済み'
  byId('status').textContent=restoring?'読み込み中…':text
  if(tab.error) notice(tab.error.message+' 編集内容は残っています。再試行するか、別ページに保護してください。',true)
}
let mutationTail=Promise.resolve(),deleteTail=Promise.resolve()
const titleCache=new Map()
function enqueueMutation(action){const task=mutationTail.catch(()=>{}).then(action);mutationTail=task.catch(()=>{});return task}
const workerSend=saveTransport(token,client)
const send=value=>enqueueMutation(()=>{
  const tab=tabs.get(value.id)||closingTabs.get(value.id)
  if(tab?.external)return saveExternal(api,tab.external,value)
  return tab?.protected?api('save',value):workerSend(value)
})
send.forget=workerSend.forget
const autosave=new Autosave(id=>Note.snapshotFor(id),send,updateState)
function hasUnsaved() { return [...tabs.values(),...closingTabs.values()].some(tab=>autosave.dirty(tab)||tab.pending)||importBusy>0||fileBusy>0||tree?.busy||windows?.busy||diagramPending() }

function applySettings(value) {
  autosave.enabled=value.autoSave!==false;byId('auto-save').checked=autosave.automatic(tabs.get(current))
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
function rememberTabs() { if(!restoring&&!detachedWindow)queuePreferences({tabs:[...tabs.values()].filter(t=>!t.external&&!t.loading&&t.revision&&!t.deleting).map(t=>t.id),activeTab:tabs.get(current)?.external?'':current||''}) }
function titleFor(id) {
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
async function foreground(action,text){
  const dialog=document.createElement('dialog');dialog.className='settings-dialog';dialog.textContent=text;dialog.oncancel=e=>e.preventDefault();document.body.append(dialog);dialog.showModal();fileBusy++
  try{return await action()}finally{fileBusy--;dialog.close();dialog.remove()}
}
async function setPassword(id=current){
  const tab=tabs.get(id);if(!tab||tab.loading)return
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
setInterval(renderUpdated,10000);addEventListener('resize',()=>{renderTabs();renderUpdated()})
for(const [button,key] of [['recent-label','recentCollapsed'],['pages-label','pagesCollapsed']])byId(button).onclick=()=>{queuePreferences({[key]:!preferences[key]});renderRecent()}
function renderTabs() {
  const list=byId('tabs'); list.replaceChildren()
  const count=[...tabs.values()].filter(t=>!t.deleting).length
  list.style.gridTemplateColumns=`repeat(${Math.max(1,Math.floor((list.clientWidth+3)/163),Math.ceil(count/5))},minmax(0,1fr))`
  for(const tab of tabs.values()) {
    if(tab.deleting)continue
    const item=document.createElement('div'); item.className='document-tab'; item.dataset.id=tab.id
    const button=document.createElement('button'); button.className='tab-select'; button.setAttribute('role','tab')
    button.id='tab-'+tab.id; button.setAttribute('aria-controls','paper'); button.setAttribute('aria-selected',String(tab.id===current))
    button.tabIndex=tab.id===current?0:-1; button.title=titleFor(tab.id)
    const info=Note.tabInfo(tab.id)
    button.append(...(tab.protected?[document.createTextNode('🔒 ')]:[]),info.icon?document.createTextNode(info.icon+' '):icon('file'),document.createTextNode(titleFor(tab.id)))
    button.onclick=()=>navigate(()=>activate(tab.id))
    const state=document.createElement('span'); state.className='tab-state'
    state.textContent=tab.error?'!':tab.saving?'◌':autosave.dirty(tab)?'●':''
    state.title=tab.error?'保存に失敗':tab.saving?'保存中':autosave.dirty(tab)?'未保存の変更':''
    const close=document.createElement('button'); close.className='tab-close'; close.append(icon('close'));close.setAttribute('aria-label',titleFor(tab.id)+'のタブを閉じる')
    close.onclick=()=>requestClose(tab.id); item.onauxclick=e=>{if(e.button===1){e.preventDefault();requestClose(tab.id)}}
    item.classList.toggle('tab-moving',!!tab.moving)
    if(tab.external)item.classList.add('external-tab')
    else windows?.bind(item,tab.id)
    item.append(button,state,close);list.append(item)
  }
  byId('paper').setAttribute('aria-labelledby',current?'tab-'+current:'')
}
const recentFiles=new Map()
function rememberPage(id){
  const tab=tabs.get(id)
  if(tab?.transient||(tab?.external&&!tab.recentId))return
  const key=tab?.recentId||id
  const recentPages=[key,...(preferences.recentPages||[]).filter(item=>item!==key)].slice(0,50)
  queuePreferences({recentPages})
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
function renderRecent(){
  const list=byId('recent-pages');list.replaceChildren();const count=preferences.recentPageCount??5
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
Note.folderPath=()=>tree?.path(current)||[]
Note.blockTargets=()=>pages.filter(page=>{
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

function renderPages() { tree?.render();renderRecent();Note.refreshOutline() }
async function refreshPages() {
  const info=await api('list',{brief:true});pages=[...info.pages,...pages.filter(p=>tabs.has(p.id)&&!info.pages.some(item=>item.id===p.id))];root=info.root
  byId('version').textContent=info.version;if(tree)await tree.refresh();renderPages()
  renderRecoveries(info)
}
async function restorePage(item){
  if(item.protected){const password=await passwordDialog();if(password===null)throw Error('復元をキャンセルしました。');await api('unlock',{id:item.id,password,recovery:true})}
  return api('restore',{id:item.id})
}
function renderRecoveries(info){
  const recovery=byId('recovery');recovery.replaceChildren()
  for(const item of info.recovery||[]) {
    const button=document.createElement('button');button.className='recovery-row';button.textContent='保護データを復元 · '+item.title;button.disabled=!!item.invalid
    button.onclick=()=>navigate(async()=>{checkCapacity();const page=await restorePage(item);await refreshPages();await openPage(page.id)})
    recovery.append(button)
  }
}
function checkCapacity() { const columns=Math.max(1,Math.floor((byId('tabs').clientWidth+3)/163));if([...tabs.values()].filter(t=>!t.deleting).length>=Math.min(100,columns*5)) throw Error('タブは5行までです。タブを閉じてから開いてください。') }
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
  if(!tab||tab.external||tab.loading||tab.deleting)return false
  const doc=Note.snapshotFor(tab.id).document
  const meaningful=node=>!!node.text?.trim()||['image','horizontalRule','tableOfContents','table'].includes(node.type)||(node.content||[]).some(meaningful)
  return !doc.attrs?.icon&&!meaningful(doc)
}
function leavePage(tab){
  if(tab.deleting)return
  titleCache.set(tab.id,Note.tabInfo(tab.id))
  if(ownsDiagram(tab.id)&&isEmptyPage(tab))return
  if(isEmptyPage(tab))queueMicrotask(()=>deletePage({id:tab.id,kind:'page'},true).catch(report))
  else if(autosave.automatic(tab))autosave.save(tab).catch(()=>{})
}
byId('auto-save').onchange=()=>{
  const tab=tabs.get(current),enabled=byId('auto-save').checked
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
  rememberPage(id);rememberTabs();byId('workspace').classList.remove('sidebar-open')
}
function loadingState(){
  const loading=!!tabs.get(current)?.loading
  if(loading)byId('status').textContent='読み込み中…'
  byId('page-loading').hidden=!loading;byId('paper').inert=loading;byId('paper').classList.toggle('page-is-loading',loading)
  for(const id of ['save','page-menu','open'])byId(id).disabled=loading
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
async function openPage(id,background=false,automatic=false) {
  if(closingTabs.has(id)){tabs.set(id,closingTabs.get(id));closingTabs.delete(id);activate(id);return}
  if(tabs.has(id)){if(!background)activate(id);return}
  checkCapacity();const previous=current
  if(!background&&tabs.get(previous)&&!tabs.get(previous).loading)leavePage(tabs.get(previous))
  const tab={id,loading:true,change:0,committed:0,error:null,metadata:{}}
  tabs.set(id,tab);if(!background){current=id;openSequence++;loadingState()}renderTabs()
  try{
    const page=await readPage(id,automatic)
    if(!page){tabs.delete(id);if(current===id)current=null;const summary=pages.find(p=>p.id===id);if(summary)Object.assign(summary,{protected:true,title:'保護されたページ'});renderPages();return false}
    if(tabs.get(id)!==tab)return
    Object.assign(tab,{loading:false,revision:page.revision,protected:page.protected,metadata:page.metadata||{},dirtySince:0,pending:null,saving:false})
    const selected=current
    Note.openTab(id,page)
    if(selected!==id&&tabs.has(selected)&&!tabs.get(selected).loading)Note.openTab(selected)
    if(current===id){if(!automatic)rememberPage(id);notice('');updateState(tab)}
    renderPages();rememberTabs()
    return true
  }catch(error){
    if(tabs.get(id)===tab){tabs.delete(id);if(current===id){current=null;const next=tabs.has(previous)?previous:[...tabs.keys()][0];if(next)activate(next)}}
    throw error
  }finally{loadingState();renderTabs()}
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
async function closeTab(id,transferred=false) {
  const tab=tabs.get(id);if(!tab||tab.deleting||tab.moving)return
  if(ownsDiagram(id)){focusDiagram();throw Error('図の編集を閉じてから元のタブを閉じてください。')}
  if(tab.external){
    if(tab.confirming)return
    tab.confirming=true;fileBusy++
    Note.setTabsEditable([id],false)
    try{
      if(!await finishExternal(tab))return
      await api('external-close',{id})
      tabs.delete(id);autosave.forget(tab);Note.closeTab(id);titleCache.delete(id)
      if(current===id){current=null;const next=[...tabs.values()].find(t=>!t.deleting)?.id;if(next)activate(next);else await newPage()}
      rememberTabs();renderTabs();renderPages()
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
    titleCache.set(id,Note.tabInfo(id));tabs.delete(id);autosave.forget(tab);Note.closeTab(id)
    if(tab.transient)pages=pages.filter(p=>p.id!==id)
    if(current===id){current=null;const next=[...tabs.values()].find(t=>!t.deleting)?.id;if(next)activate(next)}
    rememberTabs();renderTabs();renderPages()
    if(!tabs.size){
      for(const pending of [...closingTabs.values()])await autosave.flush(pending)
      await deleteTail;await mutationTail;await creationTail;await tree.settled();await flushPreferences()
      if(!tabs.size&&!hasUnsaved()){window.close();notice('タブを移動しました。このウィンドウは閉じられます。')}
    }
    return
  }
  if(isEmptyPage(tab)){return deletePage({id,kind:'page'},true)}
  titleCache.set(id,Note.tabInfo(id))
  if(tab.protected){
    Note.setTabsEditable([id],false)
    try{await foreground(async()=>{await autosave.flush(tab);await api('lock',{id})},'保護ページを保存して閉じています')}
    catch(error){Note.setTabsEditable([id],true);throw error}
  }
  if(tab.loading){tabs.delete(id);if(current===id){current=null;const next=[...tabs.values()].find(t=>!t.deleting)?.id;if(next)activate(next);else await newPage()}loadingState();renderTabs();return}
  tabs.delete(id);closingTabs.set(id,tab)
  if(current===id){current=null;const next=[...tabs.values()].find(t=>!t.deleting)?.id;if(next)activate(next);else await newPage()}
  rememberTabs();renderTabs();renderPages()
  autosave.flush(tab).then(()=>{
    if(closingTabs.get(id)!==tab)return
    closingTabs.delete(id);autosave.forget(tab);Note.closeTab(id)
  }).catch(error=>{
    if(closingTabs.get(id)===tab){closingTabs.delete(id);tabs.set(id,tab);activate(id);rememberTabs()}
    report(Error('閉じたページを保存できなかったため、タブを戻しました。'+error.message))
  })
}
addEventListener('potion-change',()=>{
  const tab=tabs.get(current);if(!tab||tab.loading||!active)return
  if(tab.transient){tab.transient=false;rememberPage(tab.id)}
  autosave.changed(tab);titleCache.set(tab.id,Note.tabInfo(tab.id))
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
  const id=current,tab=tabs.get(id)
  if(!tab||tab.loading||window.noteEditor.view.composing)throw Error('読み込みや文字の変換を終えてから書き出してください。')
  if(format==='pdf'||format==='print'){
    await Note.imagesReady()
    if(id!==current)return
    if(format==='pdf')notice('印刷画面のプリンターで「PDF として保存」を選んでください。')
    window.print();return
  }
  // 書き出す操作で外部文書を上書きしない。
  if(!tab.external)await autosave.flush(tab)
  const result=await api('export',tab.external?{format,...Note.snapshotFor(id)}:{id,format})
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
  return Note.fromMarkdown(result.text,result.name,warnings)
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
function importPage() {
  const parent=tree.parent
  showImport({convert:payload=>api('import',payload),commit:async result=>{
    const opened=await openDocument(result)
    if(opened)await navigate(()=>newPage(parent,{document:opened.document,assets:result.assets||{}},false),true)
  }})
}
async function openExternal(file,handle,previousId){
  if(closing||restoring)throw Error('起動または終了処理中です。')
  checkCapacity();fileBusy++
  let result
  try{
    notice('ファイルを開いています…')
    const request=file?{...await filePayload(file),previous:previousId}:previousId?{recent:previousId}:{queued:true}
    result=await api('external-open',request)
    if(!result.name){notice('');return}
    const opened=await openDocument(result)
    if(!opened){
      api('external-remember',{ticket:result.ticket,cancel:true}).catch(()=>{})
      notice('');return
    }
    let recentId
    try{recentId=(await api('external-remember',{ticket:result.ticket})).recentId}
    catch{result.recentError=true}
    await navigate(async()=>{
      checkCapacity()
      const {document,copy}=opened
      if(recentId)recentFiles.set(recentId,{filename:result.filename,dropped:!!file,handle})
      if(copy){
        await newPage(tree.parent,{document,assets:{}},false,true,recentId)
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
    if(result.recentError)notice('ファイルを開きましたが、履歴を保存できませんでした。')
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
async function duplicatePage(){if(tabs.get(current)?.protected&&!confirm('保護された内容を暗号化されていない新しいページへ複製しますか？'))return;return newPage(tree?.pageParent(current),Note.duplicateSnapshotFor(current))}
async function protect() {
  const original=tabs.get(current);checkCapacity()
  if(original.pending)try{await original.pending}catch{}
  const value=Note.snapshotFor(original.id),change=original.change
  const page=await api('create',{document:value.document,assets:value.assets})
  // 応答を待つ間の追加編集を、保存済みと取り違えない。
  if(!original.external&&original.change===change) { original.committed=change;original.error=null }
  await refreshPages();await openPage(page.id)
  byId('status').textContent='別ページに保存済み';notice('別ページに保存しました。元のタブと、保存中に追加した編集も残しています。')
}
addEventListener('potion-action',event=>{
  const actions={password:()=>setPassword(),print:()=>exportPage('print'),save:async()=>{await autosave.flush(tabs.get(current));notice('')},new:()=>navigate(newPage),open:importPage,saveAs:()=>exportPage(),duplicate:()=>navigate(duplicatePage),copy:()=>Note.copy('markdown',true),force:showForce,restart:requestRestart,exit:()=>api('exit').then(heartbeat)}
  const action=event.detail;Promise.resolve().then(typeof action==='object'?()=>exportPage(action.format):actions[action]||(()=>{})).catch(report)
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
byId('tabs').addEventListener('keydown',event=>{
  const keys=[...tabs.keys()],index=keys.indexOf(current)
  if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){
    event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?keys.length-1:(index+(event.key==='ArrowRight'?1:-1)+keys.length)%keys.length
    navigate(()=>{activate(keys[next]);byId('tab-'+keys[next])?.focus()})
  }
})
document.addEventListener('keydown',event=>{
  if(closing||event.target.closest?.('dialog[open]')||event.isComposing||window.noteEditor.view.composing)return
  if(event.ctrlKey && event.altKey && event.key.toLowerCase()==='w'){event.preventDefault();navigate(()=>closeTab(current))}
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
  byId('rescue').disabled=forceDialog.querySelector('[data-force="tab"]').disabled=!tab||tab.loading
  forceDialog.showModal()
}
byId('connection-force').onclick=byId('notice-force').onclick=showForce
byId('force-cancel').onclick=()=>forceDialog.close()
forceDialog.onkeydown=event=>event.stopPropagation()
byId('rescue').onclick=()=>{
  const tab=tabs.get(current),info=byId('rescue-info')
  if(!tab||tab.loading)return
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
  if(closing||!active||restoring||fileBusy||importBusy||windows?.busy||tree?.busy||diagramPending()||
    window.noteEditor?.view.composing||closingTabs.size||[...tabs.values()].some(t=>t.pending||t.loading||t.moving||t.deleting))
    throw Error('保存中の処理や入力、図の編集を終えてから実行してください。')
}
async function discardTab(tab){
  if(!tab||current!==tab.id)return
  checkForce()
  if(tab.protected){
    clearTimeout(tab.timer)
    Note.setTabsEditable([tab.id],false)
    try{await api('lock',{id:tab.id})}
    catch(error){Note.setTabsEditable([tab.id],true);autosave.schedule(tab);throw error}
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
  window.close()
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
  active=false
  const body={token,client,drafts:[]};let size=0
  for(const tab of [...tabs.values(),...closingTabs.values()])if(!discardWindow&&!tab.loading&&!tab.discarded&&autosave.dirty(tab)){
    const value={...Note.snapshotFor(tab.id),id:tab.id,revision:tab.revision};delete value.composing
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
    if(!connectionWarning.hidden){
      connectionWarning.hidden=true
      byId('restart-help').textContent=''
    }
    if(result.update){byId('version').title=`Potion ${result.update} を利用できます。終了してランチャーから起動してください。`}
    if(result.external&&!result.exit&&!restoring&&!detachedWindow&&!fileBusy&&!importBusy&&current&&!window.noteEditor.view.composing&&!document.querySelector('dialog:modal')){
      openExternal().catch(report)
    }
    if(result.exit && exitRequest!==result.exit){
      exitRequest=result.exit
      try {
        const request=await forceRequest
        forceRequest=null
        const force=request?.exit===result.exit
        if(diagramPending()){focusDiagram();throw Error('図の編集を閉じてから終了してください。')}
        if(fileBusy||importBusy||windows?.busy||window.noteEditor.view.composing)throw Error('入力や取込を終えてから終了してください。')
        closing=true;await navigation;window.noteEditor.setEditable(false,false)
        if(force){
          if(closingTabs.size||[...tabs.values()].some(t=>t.pending||t.loading||t.change!==request.changes.get(t)))
            throw Error('確認後に編集や保存状態が変わりました。もう一度操作してください。')
          for(const tab of tabs.values())clearTimeout(tab.timer)
        }else for(const tab of [...tabs.values(),...closingTabs.values()])if(!tab.loading){
          if(tab.external){
            if(!await finishExternal(tab))throw Error('終了をキャンセルしました。')
          }else await autosave.flush(tab)
        }
        await deleteTail;await mutationTail;await creationTail;await tree.settled()
        if(force)await flushPreferences().catch(()=>{})
        else await flushPreferences()
        await api('exit-ready',{request:exitRequest})
        if(force){closeWithoutSaving();return}
        for(const tab of tabs.values())if(tab.external&&autosave.dirty(tab)){tab.discarded=true;tab.committed=tab.change}
        const status=result.restart?'再起動を待っています':'終了しました'
        byId('status').textContent=status;notice(status+'。このウィンドウは閉じてかまいません。')
        active=false;window.close()
      } catch(error){
        await api('exit-ready',{request:exitRequest,cancel:true}).catch(()=>{})
        closing=false;window.noteEditor.setEditable(true,false);exitRequest=null
        for(const tab of tabs.values())autosave.schedule(tab)
        report(error)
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
      for(const id of result.deleted)titleCache.delete(id);pages=pages.filter(p=>!result.deleted.includes(p.id));queuePreferences({recentPages:(preferences.recentPages||[]).filter(id=>!result.deleted.includes(id))})
      await refreshPages();rememberTabs()
    }catch(error){if(deleted){report(Error('削除は完了しましたが一覧を更新できません。'+error.message));return}for(const tab of affectedTabs)tab.deleting=false;Note.setTabsEditable(affectedTabs.map(t=>t.id),true);if(tabs.has(previous))activate(previous);report(Error('削除できなかったため表示を戻しました。'+error.message))}
    finally{for(const id of affected)deletingIds.delete(id);tree.show(affected);fileBusy--;renderTabs();renderPages()}
  };deleteTail=deleteTail.catch(()=>{}).then(run)
}
async function start(){
  window.noteEditor.setEditable(false)
  let settingsError
  const listing=api('list',{brief:true})
  try{preferences=await api('preferences')}catch(error){preferencesReady=false;settingsError=error}
  if(preferences.recentPages?.some(key=>key.startsWith('file:'))){
    try{
      const files=await api('external-recent')
      for(const key of preferences.recentPages)if(key.startsWith('file:')&&files[key])recentFiles.set(key,files[key])
    }catch{notice('外部ファイルの履歴を読み込めませんでした。')}
  }
  sidebar=initSidebar(preferences,queuePreferences)
  applySettings(preferences)
  tree=createTree({api,pages:()=>pages,current:()=>current,title:titleFor,openPage:id=>requestOpen(id),protection:(id,action)=>navigate(()=>pageProtection(id,action)),createPage:parent=>navigate(()=>newPage(parent)),deletePage:node=>navigate(()=>deletePage(node)),preferences,savePreferences:queuePreferences,report})
  const info=await listing;pages=info.pages;root=info.root;byId('version').textContent=info.version;renderPages()
  const startupSequence=openSequence;restoring=false
  await tree.refresh();renderPages()
  const restore=(detachedWindow||preferences.restoreTabs===false?[]:preferences.tabs||[]).filter(id=>pages.some(p=>p.id===id&&!p.invalid)),selected=preferences.activeTab
  restoring=false
  const initial=restore.includes(selected)?selected:restore[0]||pages.find(p=>!p.invalid)?.id
  // 一覧を表示した直後から、クリックされたページを通常の読込みキューへ入れる。
  windows=tabWindows({client,token,launch,tabs,current:()=>current,flush:tab=>autosave.flush(tab),empty:isEmptyPage,open:id=>openPage(id),create:()=>newPage(null),close:id=>closeTab(id,true),freeze:(id,locked)=>Note.setTabsEditable([id],!locked),report,notice,render:renderTabs})
  if(detachedWindow){await newPage(null);windows.start()}
  else if(openSequence===startupSequence)await navigate(async()=>{
    const candidates=[...new Set([initial,...restore,...pages.filter(p=>!p.invalid&&!p.protected).map(p=>p.id)])].filter(Boolean)
    for(const id of candidates){if(await openPage(id,false,true))break}
    if(!current)await newPage()
  });else await navigation
  rememberTabs();if(current)updateState(tabs.get(current))
  heartbeat()
  if(settingsError)notice('画面設定は読み込めませんでした。元の設定ファイルは残しています。')
  for(const id of restore)if(!tabs.has(id)&&tabs.size<100&&!pages.find(p=>p.id===id)?.protected){await navigation;try{await openPage(id,true,true)}catch(error){report(error)}}
  for(const page of [...pages]){
    if(!active)break
    await navigation
    try{const summary=await api('page-summary',{id:page.id});const existing=pages.find(p=>p.id===page.id);if(existing&&!tabs.has(page.id))Object.assign(existing,summary);renderPages()}catch{}
  }
  api('recoveries').then(renderRecoveries).catch(report)
}
start().catch(error=>{byId('status').textContent='開けません';report(error)})
