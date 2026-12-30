import {icon} from './icons.js'
import {openingSeconds,replayOpening} from './opening.js'
import {logo,overflow,unlock} from './potion-logo.js'

export const fonts={sans:'"Segoe UI","Yu Gothic UI",Meiryo,sans-serif',meiryo:'Meiryo,sans-serif',serif:'Georgia,"Yu Mincho",serif',mono:'Consolas,"MS Gothic",monospace'}
const fontLabels={sans:'標準',meiryo:'メイリオ',serif:'明朝',mono:'等幅'}
function fontValue(name){
  if(typeof name==='string'&&name.startsWith('win:'))return JSON.stringify(name.slice(4))+','+fonts.sans
  return Object.hasOwn(fonts,name)?fonts[name]:fonts.sans
}
export function applyAppearance(p){
 document.body.classList.toggle('dark',p.theme==='dark'||(p.theme==='system'&&matchMedia('(prefers-color-scheme: dark)').matches))
 document.body.classList.toggle('no-motion',p.animations===false)
 const style=document.body.style
 style.setProperty('--blue',p.accent||'#7952dc');style.setProperty('--accent',p.accent||'#7952dc')
 if(p.accent&&p.accent!=='#7952dc')style.setProperty('--selected','color-mix(in srgb,var(--blue) 24%,var(--panel))')
 else style.removeProperty('--selected')
 style.setProperty('--ui-font',fontValue(p.uiFont));style.setProperty('--text-font',fontValue(p.textFont))
 style.setProperty('--text-size',(p.textSize||16)+'px');style.setProperty('--code-size',(p.codeSize||14)+'px')
 const classes=document.body.classList
 const vertical=p.showTabs!==false&&!!p.verticalTabs
 classes.toggle('hide-tabs',p.showTabs===false)
 classes.toggle('vertical-tabs',vertical)
 classes.toggle('compact-tabs',vertical&&!!p.compactTabs)
 classes.toggle('hide-unread',p.showUnread===false)
 classes.toggle('hide-unread-counts',p.showUnreadCount===false)
 classes.toggle('hide-modified',p.showModified===false)
 classes.toggle('hide-window-title',!!p.hideWindowTitle)
 window.dispatchEvent(new Event('potion-title-privacy'))
}

const el=(tag,text,cls)=>{
  const node=document.createElement(tag)
  if(text)node.textContent=text
  if(cls)node.className=cls
  return node
}
const categories=[
  [0,'基本','layout'],[1,'外観','theme'],[3,'通知','clock'],[4,'プライバシー','person'],
  [5,'ページテンプレート','copy'],[2,'Potion について','info'],[6,'開発','code']
]
const accents=[
  ['バイオレット','#7952dc'],['インディゴ','#5154c9'],['ブルー','#2468cb'],['シアン','#007da6'],['ティール','#008074'],
  ['グリーン','#287e4e'],['オレンジ','#bc5b17'],['レッド','#c73945'],['ピンク','#bd3a7a'],['スレート','#58647a']
]

// 画面起動時のフォント列挙を避ける。設定を開いている間は両方の選択欄で結果を共有する。
function chooseFont({label,current,load,select}){
  const picker=el('dialog',null,'settings-font-picker'),close=el('button','キャンセル')
  picker.setAttribute('aria-label',label)
  const head=el('div'),query=el('input'),list=el('div',null,'settings-font-list')
  query.type='search';query.placeholder='フォント名で絞り込み'
  query.setAttribute('aria-label',query.placeholder)
  const status=el('small','フォントを読み込んでいます…')
  status.setAttribute('role','status')
  const options=Object.entries(fontLabels)
  let active
  function highlight(item){
    active?.classList.remove('highlight')
    active=item
    active?.classList.add('highlight')
    active?.scrollIntoView({block:'nearest'})
  }
  function filter(){
    const needle=query.value.trim().normalize('NFKC').toLowerCase()
    const entries=document.createDocumentFragment()
    for(const [value,name] of options){
      if(!name.normalize('NFKC').toLowerCase().includes(needle))continue
      const button=el('button',name)
      button.setAttribute('aria-pressed',String(value===current))
      button.setAttribute('aria-label',name)
      const preview=el('span','Aa あ')
      preview.style.fontFamily=fontValue(value)
      button.prepend(preview)
      button.onclick=()=>{select(value);picker.close()}
      entries.append(button)
    }
    if(!entries.childElementCount)entries.append(el('p','該当するフォントはありません。'))
    list.replaceChildren(entries)
    highlight(list.querySelector('[aria-pressed=true]')||list.querySelector('button'))
  }
  query.oninput=filter
  picker.onkeydown=e=>{
    e.stopPropagation()
    if(e.isComposing)return
    if(e.key==='Enter'&&e.target===query){e.preventDefault();active?.click()}
    if(!active||!['ArrowDown','ArrowUp'].includes(e.key))return
    e.preventDefault()
    const item=e.target.closest('.settings-font-list button')||active
    highlight(e.key==='ArrowDown'?item.nextElementSibling||list.firstChild:item.previousElementSibling||list.lastChild)
    query.focus()
  }
  close.onclick=()=>picker.close()
  picker.onclose=()=>picker.remove()
  head.append(el('strong',label),close)
  picker.append(head,query,status,list);document.body.append(picker)
  picker.showModal();query.focus();filter()
  load().then(names=>{
    if(!picker.open)return
    const presets=new Set(Object.values(fontLabels))
    for(const name of names)if(!presets.has(name))options.push(['win:'+name,name])
    status.textContent=names.length?'':'Windowsのフォントを取得できませんでした。'
    filter()
  }).catch(()=>{status.textContent='Windowsのフォントを取得できませんでした。'})
}

export async function showSettings({read,save,api,preview,exported,pages,templates,restart}){
  if(document.querySelector('.settings-dialog'))return
  const info=await api('settings')
  if(document.querySelector('.settings-dialog'))return
  const original=read(),draft={...original},fields=new Map(),panels=[],buttons=[]
  const dialog=el('dialog',null,'settings-dialog settings-hub')
  dialog.setAttribute('aria-labelledby','settings-heading')
  const rail=el('div',null,'settings-rail'),brand=el('div','Potion','settings-brand')
  brand.prepend(logo(30))
  const nav=el('div',null,'settings-tabs')
  nav.setAttribute('role','tablist');nav.setAttribute('aria-label','設定の項目')
  const main=el('div',null,'settings-main'),head=el('div',null,'settings-head')
  const heading=el('h2');heading.id='settings-heading'
  const close=el('button');close.append(icon('close'));close.setAttribute('aria-label','設定を閉じる')
  const status=el('p',null,'settings-status');status.setAttribute('role','status')
  const footer=el('div',null,'settings-footer')
  const defaults=el('button','既定値'),cancel=el('button','キャンセル'),submit=el('button','保存','settings-primary')
  let selected=-1,busy=false,leaving=false,logoClicks=0,initialStartup
  const committed={...original},modified=new Set()
  let timer,writing=Promise.resolve()
  const hint=el('span','変更は自動保存されます。','settings-hint')
  const motion=()=>!document.body.classList.contains('no-motion')&&!matchMedia('(prefers-reduced-motion: reduce)').matches
  const visible=()=>categories.filter(([i])=>!buttons[i].hidden).map(([i])=>i)
  function select(index){
    const previous=selected;selected=index
    heading.textContent=buttons[index].textContent
    nav.style.setProperty('--selected-tab',visible().indexOf(index))
    panels.forEach((panel,i)=>{
      panel.hidden=panel.inert=i!==index
      panel.classList.remove('settings-panel-enter')
    })
    if(previous!==-1&&previous!==index&&motion()){
      const panel=panels[index]
      panel.style.setProperty('--panel-direction',visible().indexOf(index)>visible().indexOf(previous)?'12px':'-12px')
      void panel.offsetWidth;panel.classList.add('settings-panel-enter')
    }
    buttons.forEach((button,i)=>{
      button.setAttribute('aria-selected',String(i===index))
      button.tabIndex=i===index?0:-1
    })
    defaults.hidden=[2,5,6].includes(index)
    if(index===6)diagnose()
  }
  for(const [i,label,symbol] of categories){
    const button=el('button',label),panel=el('section',null,'settings-panel')
    button.prepend(icon(symbol));button.setAttribute('role','tab');button.id='settings-tab-'+i
    button.setAttribute('aria-controls','settings-panel-'+i);panel.id='settings-panel-'+i
    panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',button.id)
    // 選択済みのカテゴリをドラッグすると、ポインターが通った項目に切り替える。
    let dragging=false
    button.onclick=event=>{if(!dragging||!event.detail)select(i)}
    button.onpointerdown=event=>{
      dragging=false
      if(i===selected&&event.button===0&&event.pointerType==='mouse')button.setPointerCapture(event.pointerId)
    }
    button.onpointermove=event=>{
      if(!button.hasPointerCapture(event.pointerId)||!(event.buttons&1))return
      const next=buttons.indexOf(document.elementFromPoint(event.clientX,event.clientY)?.closest('[role=tab]'))
      if(next<0||next===selected)return
      dragging=true;select(next)
    }
    button.onpointerup=()=>{if(dragging)buttons[selected].focus({preventScroll:true})}
    button.onkeydown=event=>{
      if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key))return
      event.preventDefault()
      const ids=visible(),dir=['ArrowDown','ArrowRight'].includes(event.key)?1:-1
      const next=event.key==='Home'?ids[0]:event.key==='End'?ids.at(-1):ids[(ids.indexOf(i)+dir+ids.length)%ids.length]
      select(next);buttons[next].focus()
    }
    buttons[i]=button;panels[i]=panel;nav.append(button)
  }
  function group(index,title){
    const box=el('div',null,'settings-group')
    panels[index].append(el('h3',title),box)
    return box
  }
  function row(box,symbol,title,hint,control,tag='label'){
    const line=el(tag,null,'settings-row'),copy=el('span',title,'setting-caption')
    const glyph=el('span',null,'setting-icon');glyph.append(icon(symbol))
    if(hint)copy.append(el('small',hint))
    line.append(glyph,copy,control);box.append(line)
    return line
  }
  function field(box,key,symbol,label,hint='',options){
    const kind=!options?'checkbox':Array.isArray(options)?'select':options.type
    const input=el(kind==='select'?'select':'input')
    input.name=key;input.setAttribute('aria-label',label)
    if(kind==='select')for(const [value,text] of options){
      const option=el('option',text);option.value=value;input.append(option)
    }
    else if(kind==='checkbox')input.type=kind
    else Object.assign(input,options,{required:true})
    const line=row(box,symbol,label,hint,input)
    const index=panels.indexOf(box.parentElement)
    fields.set(key,{input,index,kind,line})
    input.oninput=()=>{
      if(!input.validity.valid)return
      draft[key]=kind==='checkbox'?input.checked:typeof info.defaults[key]==='number'?Number(input.value):input.value
      refreshDependent();preview(draft);schedule(key)
    }
  }
  const range=(min,max,step=1)=>({type:'number',min,max,step})
  const general=group(0,'起動とアップデート')
  field(general,'autoUpdate','undo','アップデートを自動確認する','設定済みのリリース先を定期的に確認します。')
  const startup=el('input');startup.type='checkbox';startup.disabled=true
  startup.setAttribute('aria-label','PC起動時にアプリを起動する')
  const signIn=row(general,'exit','PC起動時にアプリを起動する','「保存」を押すとスタートアップの Potion.lnk を作成・削除します。',startup)
  api('settings',{action:'startup'}).then(({enabled})=>{
    if(typeof enabled!=='boolean')return
    startup.checked=initialStartup=enabled;startup.disabled=false
  }).catch(error=>{signIn.querySelector('small').textContent=error.message})
  field(general,'closeToTray','pin','画面を閉じた後も通知領域に常駐する','次回の起動から反映します。')
  const launch=group(0,'起動時の動作')
  const mode=el('select');mode.setAttribute('aria-label','起動時に開くページ')
  for(const [value,title] of [['restore','前回のタブを復元する'],['default','最初のページを開く'],['set','特定のページを開く']]){
    const option=el('option',title);option.value=value;mode.append(option)
  }
  row(launch,'file','起動時に開くページ','個人用ページを最大32件まで指定できます。',mode)
  const pageSet=el('div',null,'settings-startup-pages')
  launch.append(pageSet)
  const available=(pages?.()||[]).filter(p=>!p.invalid&&/^[a-f0-9]{32}$/.test(p.id))
  let chosen=[...(original.startupPages||[])]
  function renderStartup(){
    pageSet.hidden=mode.value!=='set'
    if(pageSet.hidden)return
    pageSet.replaceChildren()
    if(!chosen.length)chosen.push('')
    chosen.forEach((id,index)=>{
      const line=el('div'),select=el('select'),remove=el('button')
      select.setAttribute('aria-label','起動ページ '+(index+1))
      remove.setAttribute('aria-label','起動ページ '+(index+1)+' を外す')
      remove.append(icon('close'))
      const placeholder=el('option',id?'ページが見つかりません':'ページを選択');placeholder.value=''
      select.append(placeholder)
      for(const page of available){
        const option=el('option',page.title||'無題')
        option.value=page.id;option.disabled=page.id!==id&&chosen.includes(page.id)
        select.append(option)
      }
      select.value=available.some(page=>page.id===id)?id:''
      select.onchange=()=>{chosen[index]=select.value;renderStartup();stageStartup()}
      remove.onclick=()=>{chosen.splice(index,1);if(!chosen.length)mode.value='default';renderStartup();stageStartup()}
      line.append(select,remove);pageSet.append(line)
    })
    const add=el('button','ページを追加')
    add.prepend(icon('plus'));add.disabled=chosen.includes('')||chosen.length>=Math.min(32,available.length)
    add.onclick=()=>{chosen.push('');renderStartup();pageSet.querySelector('div:last-of-type select').focus()}
    pageSet.append(add)
  }
  function stageStartup(){
    if(mode.value==='set'&&chosen.some(id=>!available.some(p=>p.id===id)))return false
    draft.restoreTabs=mode.value==='restore'
    draft.startupPages=mode.value==='set'?[...chosen]:[]
    schedule('restoreTabs','startupPages')
    return true
  }
  mode.onchange=()=>{renderStartup();stageStartup()}
  field(launch,'recentPageCount','clock','最近開いたページの件数','0件にするとサイドバーから隠します。',range(0,50))
  const confirm=group(0,'操作の確認')
  confirm.append(el('p','オンにした操作は、実行前に確認画面を表示します。'))
  field(confirm,'confirmBulkClose','close','複数のタブを閉じる')
  field(confirm,'confirmPublish','person','個人ページを共有する')
  field(confirm,'confirmDuplicate','copy','ページを複製する')
  const saving=group(0,'保存と書き出し')
  field(saving,'autoSave','save','自動保存','ページ上部でも切り替えられます。')
  field(saving,'saveIdle','clock','入力が止まってから保存（ミリ秒）','日本語の入力は変換の確定を待ちます。',range(500,10000,500))
  field(saving,'saveInterval','clock','編集中の保存間隔（ミリ秒）','',range(5000,60000,1000))
  field(saving,'openExport','export','書き出した後の動作','',[['none','何もしない'],['file','ファイルを開く'],['folder','フォルダを開く']])
  const handlers=el('button','Markdown と起動リンクを登録')
  row(saving,'link','既定のアプリ','登録後に、Windowsの設定で .md を開くアプリを選びます。',handlers,'div')
  handlers.onclick=async()=>{
    handlers.disabled=true
    try{
      await api('settings',{action:'register-handlers'})
      status.textContent='登録しました。Windowsの「既定のアプリ」で .md を選んでください。'
    }catch(error){status.textContent=error.message}
    finally{handlers.disabled=false}
  }

  const transfer=group(0,'個人設定の引き継ぎ')
  const load=el('button','設定を読み込む'),output=el('button','設定を書き出す'),file=el('input')
  file.type='file';file.accept='.json';file.hidden=true
  row(transfer,'export','エクスポート','設定のみを書き出します。ページや履歴、起動先を含みません。',output,'div')
  row(transfer,'import','インポート','読み込んだ設定は「キャンセル」で元に戻せます。',load,'div')
  transfer.append(file);load.onclick=()=>file.click()
  file.onchange=async()=>{
    const chosenFile=file.files[0];file.value=''
    if(!chosenFile)return
    try{
      if(chosenFile.size>65536)throw Error('64KB以下の設定ファイルを選んでください。')
      const data=JSON.parse(await chosenFile.text())
      if(data.potionSettings!==1||Object.keys(data).some(k=>!['potionSettings','values'].includes(k)))throw Error('Potionの設定ファイルではありません。')
      const imported=await api('settings',{action:'validate',values:data.values})
      if(!dialog.open)return
      Object.assign(draft,imported);refresh();schedule(...Object.keys(imported))
      status.textContent='設定を読み込みました。「キャンセル」で元に戻せます。'
    }catch(error){status.textContent=error.message}
  }
  const values=()=>Object.fromEntries(Object.keys(info.defaults).map(key=>[key,draft[key]??info.defaults[key]]))
  output.onclick=async()=>{
    output.disabled=true
    try{
      const result=await api('settings',{action:'export',values:values()})
      if(!result.cancelled){exported(result);status.textContent='設定を書き出しました。ページやパス、履歴は含みません。'}
    }catch(error){status.textContent=error.message}
    finally{output.disabled=false}
  }
  const resets=group(0,'リセット')
  const reset=el('button','リセット…')
  row(resets,'undo','設定のリセット','テンプレートやお気に入り、Windowsの登録はそのまま残ります。',reset,'div')
  const resetList=el('div',null,'settings-reset-list');resetList.hidden=true;resets.append(resetList)
  reset.onclick=()=>{resetList.hidden=!resetList.hidden;if(!resetList.hidden)resetList.scrollIntoView({block:'nearest'})}
  for(const [index,text] of [[-1,'すべての設定'],[0,'基本'],[1,'外観'],[3,'通知'],[4,'プライバシー']]){
    const button=el('button',text)
    button.onclick=()=>{resetValues(index);resetList.hidden=true}
    resetList.append(button)
  }

  const look=group(1,'表示')
  field(look,'theme','theme','テーマ','画面の配色を選択します。',[['system','システムに合わせる'],['light','ライト'],['dark','ダーク']])
  const palette=el('div',null,'settings-palette')
  palette.setAttribute('role','group');palette.setAttribute('aria-label','アクセントカラー')
  row(look,'highlight','アクセントカラー','',palette,'div')
  function choose(key,value){
    draft[key]=value;syncControl(key);preview(draft);schedule(key)
  }
  const accent=el('input');accent.type='hidden';accent.name='accent'
  palette.append(accent)
  fields.set('accent',{input:accent,index:1,sync:value=>{
    const presets=accents.some(([,hex])=>hex===value.toLowerCase())?accents:[...accents,['以前の色',value]]
    const focused=palette.contains(document.activeElement)
    palette.replaceChildren(accent)
    for(const [name,hex] of presets){
      const selected=value.toLowerCase()===hex.toLowerCase()
      const swatch=el('button',selected?'✓':'')
      swatch.style.setProperty('--swatch',hex)
      swatch.title=name;swatch.setAttribute('aria-label',name)
      swatch.setAttribute('aria-pressed',String(selected))
      swatch.onclick=()=>choose('accent',hex)
      palette.append(swatch)
      if(focused&&selected)swatch.focus({preventScroll:true})
    }
  }})
  field(look,'animations','preview','アニメーションを有効にする','Windowsで動きを減らす設定を優先します。')
  field(look,'sidebarPinned','pin','サイドバーの展開を固定する')
  field(look,'showModified','clock','ページの更新日時を表示')
  field(group(1,'サイドバー'),'hideRecent','clock','最近開いたページを非表示','履歴の記録はプライバシー設定で変更できます。')
  const tabs=group(1,'タブ')
  field(tabs,'showTabs','list','タブバーを表示','非表示にしても開いているタブは残ります。')
  field(tabs,'verticalTabs','layout','タブの配置','',[['false','横型'],['true','縦型']])
  const vertical=fields.get('verticalTabs').input
  vertical.oninput=()=>{draft.verticalTabs=vertical.value==='true';refreshDependent();preview(draft);schedule('verticalTabs')}
  field(tabs,'compactTabs','collapse','縦型タブを自動で折りたたむ')
  field(tabs,'tabRows','table','タブの最大行数','横型のタブに適用します。',[1,2,3,4,5].map(n=>[n,n+'行']))
  const text=group(1,'フォントと文字サイズ')
  let installed
  async function loadFonts(){
    if(!installed)installed=(await api('settings',{action:'fonts'})).fonts
    return installed
  }
  for(const [key,label] of [['uiFont','画面のフォント'],['textFont','本文のフォント']]){
    const input=el('button',null,'settings-choose-font')
    input.name=key;input.setAttribute('aria-label',label);input.setAttribute('aria-haspopup','dialog')
    input.onclick=()=>chooseFont({label,current:draft[key],load:loadFonts,select:value=>choose(key,value)})
    row(text,'font',label,'',input,'div')
    fields.set(key,{input,index:1,sync:value=>{
      input.textContent=input.title=fontLabels[value]||value.slice(4)
    }})
  }
  field(text,'textSize','font','本文の文字サイズ（px）','',range(12,24))
  field(text,'codeSize','code','コードの文字サイズ（px）','',range(10,24))
  const unread=group(3,'共有ページ')
  field(unread,'showUnread','person','未読マークを表示','共有ページの更新をサイドバーに表示します。')
  field(unread,'showUnreadCount','list','未読件数を表示','ワークスペースやフォルダごとに未読件数を表示します。')
  field(group(3,'アップデート'),'updateNotice','undo','新しいバージョンを通知','バージョン表示にマウスを重ねると更新情報を確認できます。')
  const privacy=group(4,'履歴と画面の表示')
  field(privacy,'keepHistory','clock','最近開いたページを記録','オフにすると記録を止め、これまでの履歴を隠します。')
  field(privacy,'hideWindowTitle','file','ウィンドウ名からページ名を隠す','タスクバーや画面切り替えのタイトルを「Potion」にします。')
  const library=group(5,'テンプレート')
  const browse=el('button','テンプレートを開く')
  row(library,'copy','ページテンプレート','ひな形を選んで新しいページを作成します。',browse,'div')
  browse.onclick=()=>finish('close',templates)

  const about=panels[2],trigger=el('button',null,'settings-about-logo')
  trigger.id='about-logo';trigger.setAttribute('aria-label','Potion')
  trigger.append(logo(96))
  const product=el('h3','Potion'),badge=el('span','開発モード','developer-badge')
  product.append(badge)
  const updateStatus=el('p',null,'update-status');updateStatus.setAttribute('role','status')
  const check=el('button','アップデートを確認','settings-primary update-check')
  const restartButton=el('button','再起動','settings-primary update-restart')
  restartButton.onclick=()=>finish('save',restart)
  let updateVersion
  function showVersion(version,message){
    updateVersion=version||null
    restartButton.hidden=!version
    check.classList.toggle('settings-primary',!version)
    updateStatus.textContent=message||(version?`新しいバージョン ${version} が利用できます。`:'')
  }
  showVersion(info.update)
  dialog.addEventListener('update-version',({detail})=>{
    if(!check.disabled&&updateVersion!==(detail||null))showVersion(detail)
  })
  check.onclick=async()=>{
    check.disabled=restartButton.disabled=true;updateStatus.textContent='確認中…'
    try{
      const {update,message}=await api('settings',{action:'check-update'})
      showVersion(update,message)
    }
    catch(error){updateStatus.textContent=error.message}
    finally{check.disabled=restartButton.disabled=false}
  }
  about.classList.add('settings-about')
  about.append(trigger,product,el('p','バージョン '+info.version),check,updateStatus,restartButton)
  const replay=el('button','再生')
  row(group(6,'プレビュー'),'preview','起動アニメーション','設定を閉じてから約'+openingSeconds+'秒間再生します。',replay,'div')
  replay.onclick=()=>finish('close',replayOpening)
  const dev=group(6,'動作情報')
  const metrics=[]
  for(const [symbol,label,measure] of [
    ['info','バージョン',()=>info.version],
    ['layout','画面の種類',()=>window.chrome?.webview?'WebView2':'ブラウザー'],
    ['table','表示領域',()=>innerWidth+' × '+innerHeight+' px'],
    ['file','開いているタブ',()=>document.querySelectorAll('#tabs .document-tab').length+' 件'],
    ['preview','アニメーション',()=>motion()?'有効':'無効'],
    ['globe','更新先',()=>info.updateConfigured?'設定済み':'未設定']
  ]){
    const value=el('output')
    metrics.push(()=>{value.textContent=measure()})
    row(dev,symbol,label,'',value,'div')
  }
  function diagnose(){for(const show of metrics)show()}
  const update=el('button','再取得');update.onclick=diagnose
  row(dev,'undo','表示中の情報を更新','本文やファイルの場所は含みません。',update,'div')
  const disable=el('button','解除')
  row(group(6,'開発モード'),'code','開発モードを終了','外部通信や詳細ログは有効になりません。',disable,'div')
  function showDeveloper(){
    const enabled=!!draft.developer
    dialog.classList.toggle('developer',enabled)
    buttons[6].hidden=badge.hidden=!enabled
    if(!enabled&&selected===6)select(2)
  }
  function toggleDeveloper(){
    if(busy||leaving)return
    const developer=!draft.developer
    logoClicks=0
    draft.developer=developer
    showDeveloper();schedule('developer')
    status.textContent=developer?'開発モードを有効にしました。':'開発モードを解除しました。'
    if(motion()&&developer)unlock(about)
  }
  disable.onclick=toggleDeveloper
  trigger.onclick=()=>{
    if(motion())overflow(trigger.firstChild)
    if(++logoClicks>=(draft.developer?5:10))toggleDeveloper()
  }

  function refreshDependent(){
    fields.get('verticalTabs').input.disabled=!draft.showTabs
    fields.get('tabRows').input.disabled=!draft.showTabs||draft.verticalTabs
    fields.get('compactTabs').input.disabled=!draft.showTabs||!draft.verticalTabs
    fields.get('showUnreadCount').input.disabled=!draft.showUnread
    fields.get('recentPageCount').input.disabled=!draft.keepHistory
  }
  function syncControl(key){
    const {input,kind,sync}=fields.get(key)
    if(kind==='checkbox')input.checked=!!draft[key]
    else input.value=draft[key]??info.defaults[key]
    sync?.(input.value)
  }
  function refresh(){
    for(const key of fields.keys())syncControl(key)
    mode.value=draft.restoreTabs?'restore':chosen.length?'set':'default'
    renderStartup();refreshDependent();preview(draft)
  }
  dialog.addEventListener('settings-updated',({detail})=>{
    if(leaving)return
    // 別画面で確定した項目はキャンセル時の復元先も更新する。入力途中の項目は保つ。
    let startupChanged=false
    for(const [key,value] of Object.entries(detail)){
      const pending=modified.has(key)&&JSON.stringify(draft[key])!==JSON.stringify(committed[key])
      original[key]=committed[key]=value
      if(pending)continue
      modified.delete(key)
      draft[key]=value
      if(fields.has(key))syncControl(key)
      if(key==='developer')showDeveloper()
      if(key==='startupPages'||key==='restoreTabs')startupChanged=true
    }
    if(startupChanged){
      chosen=[...draft.startupPages]
      mode.value=draft.restoreTabs?'restore':chosen.length?'set':'default'
      renderStartup()
    }
    refreshDependent();preview(draft)
  })
  function resetValues(index){
    const keys=[]
    for(const [key,field] of fields)if(index===-1||field.index===index){
      draft[key]=info.defaults[key];keys.push(key)
    }
    if(index===-1||index===0){
      draft.restoreTabs=info.defaults.restoreTabs;chosen=[];draft.startupPages=[]
      keys.push('restoreTabs','startupPages')
    }
    refresh();schedule(...keys);status.textContent='既定値に戻しました。「キャンセル」で元に戻せます。'
  }
  defaults.onclick=()=>resetValues(selected)
  let afterClose
  function leave(next){
    if(busy||leaving)return
    afterClose=next;leaving=true
    if(!motion()){dialog.close();return}
    dialog.classList.add('settings-leaving')
    setTimeout(()=>dialog.close(),200)
  }
  // 変更した項目だけを順に書き込み、別画面での変更やサイドバーの状態を巻き戻さない。
  function persist(undo=false){
    clearTimeout(timer)
    const desired=undo?original:draft
    const snapshot=Object.fromEntries([...modified].map(key=>[key,desired[key]]))
    writing=writing.catch(()=>{}).then(async()=>{
      const patch=Object.fromEntries(Object.entries(snapshot).filter(([key,value])=>
        JSON.stringify(value)!==JSON.stringify(committed[key])))
      if(!Object.keys(patch).length)return
      hint.textContent='保存中…'
      await save(patch)
      Object.assign(committed,patch)
      if(!busy)preview(draft)
    })
    return writing
  }
  function schedule(...keys){
    for(const key of keys)modified.add(key)
    clearTimeout(timer)
    hint.textContent='変更を保存します…'
    timer=setTimeout(async()=>{
      try{
        await persist()
        if(!busy)hint.textContent='保存済み'
      }catch(error){
        if(!busy){hint.textContent='未保存';status.textContent='保存できませんでした。'+error.message}
      }
    },350)
  }
  function valid(){
    for(const {input,index} of fields.values()){
      if(!input.validity.valid){select(index);input.reportValidity();return false}
    }
    if(mode.value==='set'&&chosen.some(id=>!available.some(page=>page.id===id))&&
        JSON.stringify(chosen)!==JSON.stringify(original.startupPages)){
      select(0);status.textContent='起動時に開くページを選択してください。'
      pageSet.querySelector('select')?.focus();return false
    }
    return true
  }
  async function finish(action,next){
    if(busy||leaving||action!=='cancel'&&!valid())return
    const startupChanged=action==='save'&&initialStartup!==undefined&&startup.checked!==initialStartup
    const desired=startup.checked
    busy=true;dialog.inert=true
    let registering=false
    try{
      await persist(action==='cancel')
      registering=startupChanged
      if(startupChanged)await api('settings',{action:'startup',enabled:desired})
    }catch(error){
      hint.textContent='未保存'
      status.textContent=(registering?'個人設定を保存しました。起動の登録に失敗しました。':'保存できませんでした。')+error.message
      return
    }finally{busy=false;dialog.inert=false}
    leave(next)
  }
  close.onclick=()=>finish('close')
  cancel.onclick=()=>finish('cancel')
  submit.onclick=()=>finish('save')
  dialog.oncancel=event=>{event.preventDefault();finish('close')}
  dialog.onkeydown=event=>event.stopPropagation()
  dialog.onclose=()=>{
    clearTimeout(timer);preview(read())
    dialog.remove()
    if(afterClose)Promise.resolve().then(afterClose).catch(error=>window.alert(error.message))
  }
  footer.append(defaults,cancel,submit,hint)
  head.append(heading,close);rail.append(brand,nav)
  main.append(head,...panels,status,footer)
  dialog.append(rail,main);document.body.append(dialog)
  showDeveloper();refresh();select(0);dialog.showModal()
}
