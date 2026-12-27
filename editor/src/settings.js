export const fonts={sans:'"Segoe UI","Yu Gothic UI",Meiryo,sans-serif',meiryo:'Meiryo,sans-serif',serif:'Georgia,"Yu Mincho",serif',mono:'Consolas,"MS Gothic",monospace'}
export function applyAppearance(p){
 document.body.classList.toggle('dark',p.theme==='dark'||(p.theme==='system'&&matchMedia('(prefers-color-scheme: dark)').matches))
 document.body.classList.toggle('no-motion',p.animations===false)
 const style=document.body.style
 style.setProperty('--blue',p.accent||'#7952dc');style.setProperty('--accent',p.accent||'#7952dc')
 style.setProperty('--ui-font',fonts[p.uiFont]||fonts.sans);style.setProperty('--text-font',fonts[p.textFont]||fonts.sans)
 style.setProperty('--text-size',(p.textSize||16)+'px');style.setProperty('--code-size',(p.codeSize||14)+'px')
 const season=p.season==='auto'?['winter','spring','summer','autumn'][Math.floor((new Date().getMonth()+1)%12/3)]:p.season
 document.body.dataset.season=season||'none'
}
const el=(tag,text)=>{const node=document.createElement(tag);if(text)node.textContent=text;return node}
export async function showSettings({read,save,api,preview,exported}){
 if(document.querySelector('.settings-dialog'))return
 const info=await api('settings'),original=read(),draft={...original},fields=new Map(),panels=[],buttons=[]
 let selected=-1,busy=false,accepted=false
 const dialog=el('dialog');dialog.className='settings-dialog';dialog.setAttribute('aria-labelledby','settings-heading')
 const heading=el('h2','設定');heading.id='settings-heading'
 const nav=el('div');nav.className='settings-tabs';nav.setAttribute('role','tablist')
 const status=el('p');status.className='settings-status';status.setAttribute('role','status')
 const footer=el('div');footer.className='settings-footer'
 const defaults=el('button','既定値'),cancel=el('button','キャンセル'),submit=el('button','保存');submit.className='settings-primary'
 function select(index){
  const previous=selected;selected=index;nav.style.setProperty('--selected-tab',index)
  panels.forEach((panel,i)=>{panel.hidden=i!==index;panel.inert=i!==index;panel.classList.remove('settings-panel-enter')})
  if(previous!==-1&&previous!==index){const panel=panels[index];panel.style.setProperty('--panel-direction',index>previous?'16px':'-16px');void panel.offsetWidth;panel.classList.add('settings-panel-enter')}
  buttons.forEach((button,i)=>{button.setAttribute('aria-selected',String(i===index));button.tabIndex=i===index?0:-1});defaults.hidden=index===2
 }
 for(const [i,label] of ['基本','外観','情報'].entries()){
  const button=el('button',label),panel=el('section');button.setAttribute('role','tab');button.id='settings-tab-'+i;button.setAttribute('aria-controls','settings-panel-'+i);panel.id='settings-panel-'+i;panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',button.id)
  button.onclick=()=>select(i);button.onkeydown=e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();const next=e.key==='Home'?0:e.key==='End'?2:(i+(e.key==='ArrowRight'?1:2))%3;select(next);buttons[next].focus()}}
  panel.className='settings-panel';buttons.push(button);panels.push(panel);nav.append(button)
 }
 function field(index,key,label,kind,options){
  const row=el('label'),caption=el('span',label),input=el(kind==='select'?'select':'input');row.className='settings-row';input.name=key
  if(kind==='select')for(const [value,text] of options){const option=el('option',text);option.value=value;input.append(option)}
  else{input.type=kind;if(kind==='number'){[input.min,input.max,input.step]=options}}
  input.setAttribute('aria-label',label);const update=()=>{draft[key]=kind==='checkbox'?input.checked:typeof info.defaults[key]==='number'?Number(input.value):input.value;preview(draft)}
  input.oninput=update;fields.set(key,{input,index,kind});row.append(caption,input);panels[index].append(row)
 }
 function refresh(){for(const [key,{input,kind}] of fields){if(kind==='checkbox')input.checked=!!draft[key];else input.value=draft[key]??info.defaults[key]}preview(draft)}
 field(0,'closeToTray','画面を閉じた後も通知領域に常駐する','checkbox')
 field(0,'launchAnimation','起動アニメーションを表示する','checkbox')
 panels[0].append(el('p','常駐と起動アニメーションは次回の起動から反映します。構成ファイルで無効になっている場合は、そちらを優先します。'))
 field(0,'autoUpdate','アップデートを自動確認する','checkbox')
 field(0,'recentPageCount','最近開いたページの件数','number',[0,50,1])
 field(0,'restoreTabs','前回のタブを復元する','checkbox')
 field(0,'saveIdle','入力が止まってから保存（ミリ秒）','number',[500,10000,500])
 field(0,'saveInterval','編集中の保存間隔（ミリ秒）','number',[5000,60000,1000])
 panels[0].append(el('p','自動保存はページ上部で切り替えられます。日本語入力の変換中は確定を待ちます。'))
 field(0,'openExport','書き出した後の動作','select',[['none','何もしない'],['file','ファイルを開く'],['folder','フォルダを開く']])
 const transfer=el('div');transfer.className='settings-transfer';const load=el('button','設定を読み込む'),output=el('button','設定を書き出す'),file=el('input');file.type='file';file.accept='.json';file.hidden=true
 load.onclick=()=>file.click();file.onchange=async()=>{const chosen=file.files[0];file.value='';if(!chosen)return;try{if(chosen.size>65536)throw Error('64KB以下の設定ファイルを選んでください。');const data=JSON.parse(await chosen.text());if(data.potionSettings!==1||Object.keys(data).some(k=>!['potionSettings','values'].includes(k)))throw Error('Potionの設定ファイルではありません。');const imported=await api('settings',{action:'validate',values:data.values});if(!dialog.open)return;Object.assign(draft,imported);refresh();status.textContent='読み込みました。内容を確認して「保存」を押してください。'}catch(error){status.textContent=error.message}}
 const values=()=>Object.fromEntries([...Object.keys(info.defaults)].map(key=>[key,draft[key]??info.defaults[key]]))
 output.onclick=async()=>{output.disabled=true;try{const result=await api('settings',{action:'export',values:values()});if(result.cancelled)return;exported(result);status.textContent='設定を書き出しました。ページやパス、履歴は含みません。'}catch(error){status.textContent=error.message}finally{output.disabled=false}}
 transfer.append(load,output,file);panels[0].append(transfer)
 const handlers=el('button','Markdown と起動リンクを登録')
 const registration=el('div');registration.className='settings-transfer'
 registration.append(handlers);panels[0].append(registration,el('p','このPCの利用者に .md と potion:// を登録します。既定にするには、開いたWindowsの設定で Potion を選択してください。'))
 handlers.onclick=async()=>{
   handlers.disabled=true
   try{
     await api('settings',{action:'register-handlers'})
     status.textContent='登録しました。Windowsの「既定のアプリ」で .md を選んでください。'
   }catch(error){status.textContent=error.message}
   finally{handlers.disabled=false}
 }
 field(1,'sidebarPinned','サイドバーの展開を固定する','checkbox')
 field(1,'tabRows','タブの最大行数','select',[1,2,3,4,5].map(n=>[n,n+'行']))
 field(1,'theme','テーマ','select',[['light','ライト'],['dark','ダーク'],['system','Windowsに合わせる']])
 field(1,'season','季節の配色','select',[['none','なし'],['auto','季節に合わせる'],['spring','春'],['summer','夏'],['autumn','秋'],['winter','冬']])
 field(1,'accent','アクセントカラー','color')
 field(1,'animations','アニメーションを有効にする','checkbox')
 field(1,'uiFont','画面のフォント','select',[['sans','標準'],['meiryo','メイリオ']])
 field(1,'textFont','本文のフォント','select',[['sans','標準'],['serif','明朝'],['mono','等幅']])
 field(1,'textSize','本文の文字サイズ（px）','number',[12,24,1])
 field(1,'codeSize','コードの文字サイズ（px）','number',[10,24,1])
 panels[1].append(el('p','外観はすぐにプレビューできます。キャンセルすると元に戻ります。Windowsで動きを減らす設定が有効な場合は、そちらを優先します。'))
 const updateStatus=el('p');updateStatus.className='update-status';updateStatus.setAttribute('role','status')
 const check=el('button','アップデートを確認');check.className='settings-primary update-check';check.onclick=async()=>{check.disabled=true;try{const result=await api('settings',{action:'check-update'});updateStatus.textContent=result.message}catch(error){updateStatus.textContent=error.message}finally{check.disabled=false}}
 const logo=el('img');logo.src='potion.png';logo.width=64;logo.height=64;logo.alt='Potion'
 panels[2].classList.add('settings-about');panels[2].append(logo,el('h3','Potion'),el('p','バージョン '+info.version))
 panels[2].append(check,updateStatus)
 defaults.onclick=()=>{for(const [key,field] of fields)if(field.index===selected)draft[key]=info.defaults[key];refresh();status.textContent='このタブを既定値に戻しました。「保存」で確定します。'}
 cancel.onclick=()=>dialog.close()
 submit.onclick=async()=>{if([...fields.values()].some(({input})=>!input.reportValidity()))return;busy=true;submit.disabled=cancel.disabled=defaults.disabled=true;try{await save(values());accepted=true;dialog.close()}catch(error){status.textContent='保存できませんでした。'+error.message}finally{busy=false;submit.disabled=cancel.disabled=defaults.disabled=false}}
 dialog.oncancel=event=>{if(busy)event.preventDefault()};dialog.onkeydown=event=>event.stopPropagation()
 dialog.onclose=()=>{preview(accepted?read():original);dialog.remove()}
 footer.append(defaults,cancel,submit);dialog.append(heading,nav,...panels,status,footer);document.body.append(dialog);refresh();select(0);dialog.showModal()
}
