import {icon} from './icons.js'

const maxBytes=16*1024*1024
function modeFor(name) {
  const extension=name.split('.').pop().toLowerCase()
  return ({md:'markdown',markdown:'markdown',html:'html',htm:'html',txt:'text'})[extension]||'file'
}

export function filePayload(file,signal) {
  if(!file||file.size>maxBytes)throw Error('16MB以下のファイルを選んでください。')
  return new Promise((resolve,reject)=>{
    const reader=new FileReader()
    if(signal){
      const abort=()=>reader.abort()
      signal.addEventListener('abort',abort,{once:true})
      reader.onabort=()=>reject(signal.reason)
      reader.onloadend=()=>signal.removeEventListener('abort',abort)
    }
    reader.onload=()=>resolve({name:file.name,mode:modeFor(file.name),data:String(reader.result).split(',')[1]})
    reader.onerror=()=>reject(Error('ファイルを読み取れません。'))
    reader.readAsDataURL(file)
  })
}

export const isExcel=name=>/\.(xls[xm]?|xlam)$/i.test(name)

export function chooseSheets(filename,names){
  if(names.length===1)return Promise.resolve(names)
  const unit=/\.pptx$/i.test(filename)?'スライド':/\.docx$/i.test(filename)?'ページ':'シート'
  return new Promise(resolve=>{
    const dialog=document.createElement('dialog')
    dialog.className='transfer-dialog excel-picker'
    dialog.setAttribute('aria-labelledby','sheet-heading')
    dialog.innerHTML='<h2 id="sheet-heading">取り込む'+unit+'を選択</h2><p class="transfer-hint"></p>'+
      '<label class="sheet-all"><input type="checkbox">すべて選択<small aria-live="polite"></small></label>'+
      '<div class="sheet-list"></div><footer><button>キャンセル</button><button class="primary">取り込む</button></footer>'
    dialog.querySelector('p').textContent=filename
    const all=dialog.querySelector('input'),list=dialog.querySelector('.sheet-list')
    const [cancel,accept]=dialog.querySelectorAll('button')
    const checks=names.map(name=>{
      const row=document.createElement('label'),check=document.createElement('input')
      check.type='checkbox';check.checked=true
      row.append(check,document.createTextNode(name));list.append(row)
      return check
    })
    const selected=()=>names.filter((_,i)=>checks[i].checked)
    function update(){
      const n=selected().length
      all.checked=n===names.length;all.indeterminate=n>0&&!all.checked
      dialog.querySelector('small').textContent=n+' / '+names.length+(unit==='ページ'?' ページ':' 枚')
      accept.disabled=!n
    }
    all.onchange=()=>{for(const check of checks)check.checked=all.checked;update()}
    list.onchange=update
    cancel.onclick=()=>dialog.close()
    accept.onclick=()=>dialog.close('accept')
    dialog.onclose=()=>{dialog.remove();resolve(dialog.returnValue==='accept'?selected():null)}
    dialog.onkeydown=event=>event.stopPropagation()
    document.body.append(dialog);update();dialog.showModal()
  })
}

export function showImport({convert,commit}) {
  document.getElementById('import-dialog')?.remove()
  const dialog=document.createElement('dialog')
  dialog.id='import-dialog';dialog.className='transfer-dialog'
  dialog.setAttribute('aria-labelledby','import-title')
  dialog.innerHTML='<button class="dialog-close" aria-label="閉じる"></button><h2 id="import-title">開く</h2>'+
    '<div class="import-kinds" role="tablist" aria-label="開く場所"></div><p class="transfer-hint"></p>'+
    '<button class="import-drop">ファイルを選択、またはここへドロップ</button><input type="file" hidden>'+
    '<input type="url" required placeholder="https://example.com/article" aria-label="ウェブサイトのURL">'+
    '<button class="primary">開く</button><p role="status"></p>'
  const find=selector=>dialog.querySelector(selector)
  const close=find('.dialog-close'),kinds=find('.import-kinds'),hint=find('.transfer-hint')
  const drop=find('.import-drop'),file=find('input[type=file]'),url=find('input[type=url]'),open=find('.primary'),status=find('[role=status]')
  close.append(icon('close'));close.onclick=()=>dialog.close()
  drop.prepend(icon('upload'))
  function select(mode){
    status.textContent=''
    drop.hidden=mode==='website';url.hidden=open.hidden=!drop.hidden
    hint.textContent=drop.hidden?'公開URLの本文だけを取得し、新しいページで開きます。':
      'Markdown・HTML・テキスト・Office・PDFなどを新しいページに読み込みます（16MBまで）。Excelのシート、Wordの改ページ、PowerPointのスライドが複数あるときは、取り込む範囲を選べます。'
    for(const button of kinds.children)button.setAttribute('aria-selected',String(button.dataset.mode===mode))
    if(drop.hidden)url.focus()
  }
  async function run(payload){
    if(drop.disabled)return
    for(const button of [...kinds.children,drop,open])button.disabled=true
    status.textContent='読み込み中…'
    try{
      const request=await payload
      const selectable=request.mode==='file'&&(isExcel(request.name)||/\.(docx|pptx)$/i.test(request.name))
      let result=await convert(selectable?{...request,mode:'choose'}:request)
      if(!dialog.open)return
      if(result.sheetNames){
        const sheets=await chooseSheets(request.name,result.sheetNames)
        if(!sheets){status.textContent='';return}
        result=await convert({...request,sheets})
      }
      if(!dialog.open||!dialog.isConnected)return
      await commit(result)
      dialog.close()
    }catch(error){if(error.name==='AbortError')dialog.close();else status.textContent=error.message}
    finally{for(const button of [...kinds.children,drop,open])button.disabled=false}
  }
  for(const [value,label] of [['file','ファイル'],['website','ウェブサイト']]){
    const button=document.createElement('button')
    button.dataset.mode=value;button.textContent=label;button.setAttribute('role','tab')
    button.onclick=()=>select(value);kinds.append(button)
  }
  drop.onclick=()=>file.click()
  file.onchange=()=>{if(file.files.length)run(Promise.resolve().then(()=>filePayload(file.files[0])).finally(()=>{file.value=''}))}
  open.onclick=()=>{if(url.reportValidity())run({mode:'website',url:url.value})}
  dialog.onkeydown=event=>{
    if(event.key==='Escape'){event.stopPropagation();dialog.close()}
    if(event.key==='Enter'&&event.target===url&&!event.isComposing)open.click()
    if(event.target.getAttribute('role')==='tab'&&['ArrowLeft','ArrowRight'].includes(event.key)){
      event.preventDefault();const next=event.target===kinds.firstChild?kinds.lastChild:kinds.firstChild;next.focus();next.click()
    }
  }
  dialog.onclose=()=>dialog.remove()
  document.body.append(dialog);select('file');dialog.show()
}

// 通常のブロック移動・タブ移動・本文への画像挿入は既存の操作に任せる。
export function acceptFiles(open,report){
  function matches(event){
    const data=event.dataTransfer
    return data?.types.includes('Files')&&!(event.target.closest?.('#editor')&&data.items.length&&
      [...data.items].every(item=>/^image\/(png|jpeg)$/.test(item.type)))
  }
  const clear=()=>document.body.classList.remove('file-drag')
  addEventListener('dragover',event=>{
    if(!matches(event)){clear();return}
    event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect='copy'
    document.body.classList.add('file-drag')
  },true)
  addEventListener('dragleave',event=>{if(!event.relatedTarget)clear()},true)
  addEventListener('dragend',clear)
  addEventListener('drop',async event=>{
    clear()
    if(!matches(event))return
    event.preventDefault();event.stopPropagation()
    // Edgeではdropハンドラの同期処理中だけハンドルを取得できる。
    const items=[...event.dataTransfer.items].filter(item=>item.kind==='file')
    const requests=items.map(item=>({
      file:item.getAsFile(),handle:item.getAsFileSystemHandle?.().catch(()=>null)
    }))
    document.getElementById('import-dialog')?.close()
    const errors=[]
    for(const request of requests){
      try{
        const handle=await request.handle
        if(handle?.kind==='directory'||(!request.file&&!handle))throw Error('フォルダ内のファイルを選んでください。')
        if(await open(handle?await handle.getFile():request.file,handle)===false)break
      }catch(error){errors.push(error.message)}
    }
    if(errors.length)report(Error(errors.join(' ')))
  },true)
}

async function revisionOf(handle){
  const file=await handle.getFile()
  if(file.size>maxBytes)throw Error('元ファイルのサイズが変わりました。')
  const hash=await crypto.subtle.digest('SHA-256',await file.arrayBuffer())
  return Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('')
}

export async function saveExternal(api,external,value){
  if(!external.dropped)return api('external-save',value)
  if(!external.handle){
    if(!window.showOpenFilePicker)throw Error('元ファイルの書き込み権限を取得できません。「Potionで開く」をお試しください。')
    const [chosen]=await window.showOpenFilePicker()
    if(chosen.name!==external.filename||await revisionOf(chosen)!==value.revision)throw Error('元と同じファイルを選んでください。')
    external.handle=chosen
  }
  const handle=external.handle
  if(await handle.requestPermission({mode:'readwrite'})!=='granted')throw Error('保存には元ファイルへの書き込み許可が必要です。')
  const result=await api('external-save',value)
  const revision=await revisionOf(handle)
  if(revision===result.revision)return result
  const conflict=Error('元ファイルが外部で変更されました。上書きを中止しました。')
  if(revision!==value.revision)throw conflict
  const writer=await handle.createWritable()
  try{
    await writer.write(Uint8Array.from(atob(result.data),character=>character.charCodeAt(0)))
    if(await revisionOf(handle)!==revision)throw conflict
    await writer.close()
  }catch(error){await writer.abort().catch(()=>{});throw error}
  if(await revisionOf(handle)!==result.revision)throw Error('保存結果が一致しません。元ファイルを確認してください。')
  return result
}

export function confirmSafeImport(filename,warnings){
  return new Promise(resolve=>{
    const dialog=document.createElement('dialog')
    dialog.className='settings-dialog file-confirm safe-import'
    dialog.setAttribute('aria-labelledby','safe-import-title')
    dialog.innerHTML='<h2 id="safe-import-title">安全に読み込みますか？</h2><p></p><ul></ul>'+
      '<p>変換できる部分は通常のブロックとして新しいページに開きます。元ファイルは変更しません。</p>'+
      '<form method="dialog"><button value="cancel">キャンセル</button><button class="primary" value="safe" autofocus>安全に読み込む</button></form>'
    dialog.querySelector('p').textContent=filename+' の一部はそのまま再現できません。'
    for(const warning of warnings){
      const item=document.createElement('li')
      item.textContent=warning
      dialog.querySelector('ul').append(item)
    }
    dialog.onclose=()=>{dialog.remove();resolve(dialog.returnValue==='safe')}
    document.body.append(dialog);dialog.showModal()
  })
}

export function confirmExternal(filename){
  return new Promise(resolve=>{
    const dialog=document.createElement('dialog')
    dialog.className='settings-dialog file-confirm'
    dialog.innerHTML='<h2>変更を保存しますか？</h2><p></p><form method="dialog"><button value="discard">保存しない</button><button value="cancel" autofocus>キャンセル</button><button class="primary" value="save">保存</button></form>'
    dialog.querySelector('p').textContent=filename+' に未保存の変更があります。'
    dialog.onclose=()=>{dialog.remove();resolve(dialog.returnValue||'cancel')}
    document.body.append(dialog);dialog.showModal()
  })
}
