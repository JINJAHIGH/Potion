// 過去の本文はエディタから独立したプレビューに描画する。リンクや図を実行しない。
function previewPage(page){
  const tags={pageTitle:'h3',heading:'h4',paragraph:'p',codeBlock:'pre',blockquote:'blockquote',
    bulletList:'ul',orderedList:'ol',listItem:'li',taskItem:'li',table:'table',tableRow:'tr',
    tableCell:'td',tableHeader:'th',horizontalRule:'hr',hardBreak:'br'}
  function view(node){
    if(node.type==='text')return document.createTextNode(node.text)
    if(node.type==='image'){
      const img=document.createElement('img')
      img.loading='lazy'
      img.src=page.assets[node.attrs.src]
      img.alt=node.attrs.alt||'画像'
      return img
    }
    const element=document.createElement(tags[node.type]||'div')
    if(node.type==='taskItem')element.append(node.attrs?.checked?'☑ ':'☐ ')
    for(const child of node.content||[])element.append(view(child))
    return element
  }
  return view(page.document)
}

export async function showHistory(tab,api,restore){
  const {workspace,id,editing}=tab.shared
  const call=(action,version)=>api('shared',{action,workspace,id,version})
  const dialog=document.createElement('dialog')
  dialog.id='history-dialog'
  dialog.className='settings-dialog'
  dialog.setAttribute('aria-label','更新履歴')
  dialog.innerHTML='<h2>更新履歴</h2><div class="history-body"><nav aria-label="過去の版"></nav><section id="history-preview"></section></div>'+
    '<p role="status"></p><footer><button id="history-close">閉じる</button><button id="history-restore" disabled>この版を復元</button></footer>'
  const list=dialog.querySelector('nav'),preview=dialog.querySelector('section'),status=dialog.querySelector('p')
  const close=dialog.querySelector('#history-close'),apply=dialog.querySelector('#history-restore')
  let selected,changing=false
  apply.hidden=!editing
  close.onclick=()=>dialog.close()
  dialog.oncancel=event=>{if(changing)event.preventDefault()}
  dialog.onkeydown=event=>event.stopPropagation()
  const closed=new Promise(resolve=>{dialog.onclose=()=>{dialog.remove();resolve()}})
  document.body.append(dialog)
  dialog.showModal()
  status.textContent='履歴を読み込んでいます…'
  apply.onclick=async()=>{
    if(!selected||changing||!confirm('現在の編集を保存してから、選択した版を復元しますか？'))return
    changing=apply.disabled=close.disabled=true
    status.textContent='復元中…'
    try{await restore(selected);dialog.close()}
    catch(error){status.textContent=error.message}
    finally{changing=apply.disabled=close.disabled=false}
  }
  async function select(button,version){
    if(changing)return
    selected=version
    apply.disabled=true
    for(const item of list.children)item.setAttribute('aria-current',String(item===button))
    preview.textContent='読み込み中…'
    try{
      const page=await call('version',version)
      if(!dialog.open||selected!==version)return
      preview.replaceChildren(previewPage(page))
      preview.scrollTop=0
      apply.disabled=false
      status.textContent=editing?'復元すると、この版が最新版になります。':'復元するには編集を開始してください。'
    }catch(error){if(selected===version)preview.textContent=error.message}
  }
  call('history').then(({versions})=>{
    if(!dialog.open)return
    status.textContent=versions.length?'':'まだ過去の版はありません。'
    for(const entry of versions){
      const item=document.createElement('button')
      item.className='history-version'
      item.textContent=new Date(entry.updatedAt).toLocaleString()+'　'+entry.updatedBy
      item.title=entry.title||'無題'
      item.onclick=()=>select(item,entry.version)
      list.append(item)
    }
    list.firstChild?.click()
  }).catch(error=>{status.textContent=error.message})
  return closed
}
