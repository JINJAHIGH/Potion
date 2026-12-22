import {icon} from './icons.js'
export function showImport({mode='markdown',convert,commit}) {
  document.getElementById('import-dialog')?.remove()
  const dialog=document.createElement('dialog');dialog.id='import-dialog';dialog.className='transfer-dialog'
  const heading=document.createElement('h2');heading.textContent='取り込む';heading.id='import-title';dialog.setAttribute('aria-labelledby',heading.id)
  const close=document.createElement('button');close.className='dialog-close';close.append(icon('close'));close.setAttribute('aria-label','取込画面を閉じる');close.onclick=()=>dialog.close()
  const kinds=document.createElement('div');kinds.className='import-kinds'
  const hint=document.createElement('p');hint.className='transfer-hint'
  const drop=document.createElement('button');drop.className='import-drop';drop.type='button';drop.append(icon('upload'),document.createTextNode('ファイルを選択、またはここへドロップ'))
  const file=document.createElement('input');file.type='file';file.hidden=true
  const url=document.createElement('input');url.type='url';url.placeholder='https://example.com/article';url.setAttribute('aria-label','取り込むウェブサイトのURL')
  const fetch=document.createElement('button');fetch.textContent='本文を取得';fetch.className='primary'
  const status=document.createElement('p');status.setAttribute('role','status')
  const preview=document.createElement('textarea');preview.readOnly=true;preview.hidden=true;preview.setAttribute('aria-label','取込内容のプレビュー')
  const add=document.createElement('button');add.className='primary';add.textContent='新しいページに追加';add.hidden=true
  let result=null,busy=false,generation=0
  function select(value){mode=value;generation++;result=null;preview.hidden=add.hidden=true;status.textContent='';drop.hidden=file.hidden=mode==='website';file.hidden=true;url.hidden=fetch.hidden=mode!=='website';file.accept=({markdown:'.md,.markdown',html:'.html,.htm',text:'.txt',file:''})[mode]||''
    hint.textContent=mode==='website'?'指定した公開URLの本文を取得します。画像・スクリプトの追加読込みやログインは行いません。':'16MBまで。元ファイルは変更しません。画像説明・音声文字起こし・外部サービスによる変換は無効です。'
    for(const button of kinds.children)button.setAttribute('aria-pressed',String(button.dataset.mode===mode))
  }
  async function run(payload){if(busy)return;busy=true;const request=++generation;status.textContent='読み込み中… 編集や自動保存は続けられます。';preview.hidden=add.hidden=true;result=null
    try{const converted=await convert({...payload,mode});if(request!==generation||!dialog.open)return;result=converted;preview.value=converted.text;preview.hidden=add.hidden=false;status.textContent='内容を確認して追加してください。外部画像は取り込みません。'}catch(error){status.textContent=error.message}finally{busy=false}}
  async function read(selected){if(!selected)return;if(selected.size>16*1024*1024){status.textContent='16MB以下のファイルを選んでください。';return}const reader=new FileReader();reader.onload=()=>run({name:selected.name,data:String(reader.result).split(',')[1]});reader.onerror=()=>{status.textContent='ファイルを読み取れません。'};reader.readAsDataURL(selected)}
  for(const [value,label] of [['markdown','Markdown'],['html','HTML'],['text','テキスト'],['file','その他のファイル'],['website','ウェブサイト']]){const button=document.createElement('button');button.dataset.mode=value;button.textContent=label;button.onclick=()=>select(value);kinds.append(button)}
  drop.onclick=()=>file.click();file.onchange=()=>{read(file.files[0]);file.value=''}
  drop.ondragover=event=>{event.preventDefault();drop.classList.add('drag-over')};drop.ondragleave=()=>drop.classList.remove('drag-over');drop.ondrop=event=>{event.preventDefault();drop.classList.remove('drag-over');if(event.dataTransfer.files.length!==1){status.textContent='1ファイルずつ取り込んでください。';return}read(event.dataTransfer.files[0])}
  fetch.onclick=()=>{if(url.reportValidity())run({url:url.value})};url.required=true
  add.onclick=async()=>{if(!result)return;add.disabled=true;try{await commit(result);dialog.close()}catch(error){status.textContent=error.message}finally{add.disabled=false}}
  dialog.onkeydown=event=>{if(event.key==='Escape'){event.stopPropagation();dialog.close()}};dialog.onclose=()=>{generation++;dialog.remove()};dialog.append(close,heading,kinds,hint,drop,file,url,fetch,status,preview,add);document.body.append(dialog);select(mode);dialog.show() // 非モーダルで、変換中も本文を編集できる。
}
