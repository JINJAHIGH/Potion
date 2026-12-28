import {icon} from './icons.js'
import {fonts} from './settings.js'

function element(tag,cls,text){
  const node=document.createElement(tag)
  if(cls)node.className=cls
  if(text)node.textContent=text
  return node
}

export function showPageMenu(menu,editor,close,send,change){
  const trigger=document.getElementById('page-menu')
  const shared=Note.sharedPage?.(),temporary=Note.temporaryPage?.()
  const personal=!shared&&!temporary&&!Note.externalFile?.()
  const action=value=>()=>{close();send(value)}
  const groups=[
    [['copy','ページのコンテンツをコピー',action('copy')],
     !temporary&&['copy',shared?'個人ページにコピー':'複製',action('duplicate')],
     personal&&['link','共有ページにコピー',action('publish'),'','shared-publish'],
     personal&&Note.canSaveTemplate?.()&&['layout','テンプレートとして保存',action('template-save'),'','template-save']],
    [editor.isEditable&&['font','外観とレイアウト','appearance'],
     personal&&['private','パスワード保護',action('password')]],
    [['import','開く',action('open'),'Ctrl+O'],
     !temporary&&editor.isEditable&&['save','保存',action('save'),'Ctrl+S'],
     !temporary&&['export','書き出す','export'],
     ['file','印刷',action('print')]],
    [['redo',temporary?'Potionを再起動':'保存してPotionを再起動',action('restart')],
     ['exit',temporary?'Potionを終了':'保存してPotionを終了',action('exit')],
     ['more','強制実行…',action('force')]]
  ]
  const search=element('input')
  search.type='search';search.placeholder='アクションを検索…';search.setAttribute('aria-label','アクションを検索')
  const bar=element('div','action-search'),list=element('div','action-list')
  bar.append(icon('search'),search)
  const panel=element('div','page-flyout popover')
  menu.classList.add('page-panel')
  menu.setAttribute('role','dialog')
  menu.setAttribute('aria-label','ページメニュー')
  panel.hidden=true
  menu.replaceChildren(bar,list,panel)
  let current,timer
  const hide=()=>{
    clearTimeout(timer)
    panel.hidden=true
    current?.setAttribute('aria-expanded','false')
    current=null
  }
  function row(symbol,label,run,key){
    const b=element('button','menu-item compact')
    b.append(icon(symbol),element('span','',label))
    if(key)b.append(element('small','menu-shortcut',key))
    b.onclick=run
    return b
  }
  function open(button,type){
    hide()
    current=button
    button.setAttribute('aria-expanded','true')
    panel.replaceChildren()
    if(type==='appearance'){
      const attrs=editor.state.doc.attrs
      const options=element('div','font-options')
      for(const [id,label] of [['sans','標準'],['serif','明朝'],['mono','等幅']]){
        const b=element('button')
        b.style.fontFamily=id==='sans'?'var(--text-font)':fonts[id]
        b.append(element('span','','Ag'),element('small','',label))
        b.setAttribute('aria-pressed',String(attrs.font===id))
        b.onclick=()=>{change('font',id);open(button,type)}
        options.append(b)
      }
      panel.append(element('div','menu-heading','フォントスタイル'),options,element('hr'),element('div','menu-heading','外観'))
      for(const [id,symbol,label] of [['small','font','文字を小さく'],['wide','layout','左右の余白を縮小']]){
        const b=row(symbol,label,()=>{change(id,!attrs[id]);open(button,type)})
        b.setAttribute('role','switch')
        b.setAttribute('aria-checked',String(!!attrs[id]))
        b.append(element('i','action-switch'))
        panel.append(b)
      }
    }else{
      panel.append(element('div','menu-heading','書き出す形式'))
      for(const [format,label] of [['markdown','Markdown'],['html','HTML'],['text','テキストファイル'],['pdf','PDF']])
        panel.append(row('file',label,action({type:'export',format})))
    }
    panel.hidden=false
    const r=button.getBoundingClientRect()
    const x=r.left-panel.offsetWidth-6
    panel.style.left=Math.max(6,x)+'px'
    panel.style.top=Math.max(8,Math.min(r.top-6,innerHeight-panel.offsetHeight-10))+'px'
  }
  function filter(){
    hide();list.replaceChildren()
    const term=search.value.trim().toLowerCase()
    for(const group of groups){
      const visible=group.filter(item=>item&&item[1].toLowerCase().includes(term))
      if(!visible.length)continue
      if(list.childElementCount)list.append(element('hr'))
      for(const [symbol,label,run,key,id] of visible){
        const sub=typeof run==='string'
        const b=row(symbol,label,sub?()=>open(b,run):run,key)
        if(id)b.id=id
        if(sub){
          b.setAttribute('aria-expanded','false')
          b.append(icon('right'))
        }
        b.onmouseenter=()=>{
          clearTimeout(timer)
          timer=setTimeout(()=>sub?open(b,run):hide(),160)
        }
        b.onmouseleave=()=>clearTimeout(timer)
        list.append(b)
      }
    }
    if(!list.childElementCount)list.append(element('div','menu-heading','該当する操作はありません'))
    if(term)return
    const meta=Note.pageMetadata?.()||{}
    const footer=element('div','page-metadata')
    footer.textContent=temporary?'一時ページ · 閉じると破棄':meta.updatedAt?
      '最終更新　'+(meta.updatedBy||'この端末')+'\n'+new Date(meta.updatedAt).toLocaleString():'更新情報は次の保存時に記録されます'
    list.append(footer)
  }
  search.oninput=filter
  list.onscroll=hide
  filter()
  menu.hidden=false
  const r=trigger.getBoundingClientRect()
  menu.style.top=Math.max(8,Math.min(r.bottom+5,innerHeight-menu.offsetHeight-10))+'px'
  menu.style.left=Math.max(6,r.right-menu.offsetWidth)+'px'
  search.focus()
  return {
    cleanup(){hide();menu.classList.remove('page-panel');menu.replaceChildren()},
    keydown(e){
      if(e.key==='Escape'){
        e.preventDefault();e.stopPropagation()
        if(current){current.focus();hide()}else{close();trigger.focus()}
        return
      }
      const inside=panel.contains(e.target)
      const buttons=[...(inside?panel:list).querySelectorAll('button')]
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){
        e.preventDefault()
        const i=buttons.indexOf(e.target)
        buttons[(i+(e.key==='ArrowDown'?1:i===-1?0:-1)+buttons.length)%buttons.length]?.focus()
      }else if(e.key==='Enter'&&e.target===search)buttons[0]?.click()
      else if(e.key==='ArrowRight'&&e.target.hasAttribute('aria-expanded')){
        e.target.click();panel.querySelector('button')?.focus()
      }else if(e.key==='ArrowLeft'&&inside){current?.focus();hide()}
    }
  }
}
