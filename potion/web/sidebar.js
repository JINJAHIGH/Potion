import {icon,iconButton} from './icons.js'

const HOVER_DELAY=100, FOLD_DELAY=1000
// ツリーは表示中の項目だけを平らに並べる。開閉時だけ子の範囲をまとめて高さを変える。
export function foldBranch(nav,id,opening,render){
  if(document.body.classList.contains('no-motion')||matchMedia('(prefers-reduced-motion: reduce)').matches){
    render()
    return
  }
  for(const block of nav.querySelectorAll('.fold-branch'))block.getAnimations().forEach(a=>a.finish())
  const find=()=>nav.querySelector('.tree-row[data-id="'+id+'"]')
  function children(row){
    const result=[],depth=Number(row.style.getPropertyValue('--depth'))
    for(let node=row.nextElementSibling;node;node=node.nextElementSibling){
      if(node.matches('.tree-row')&&Number(node.style.getPropertyValue('--depth'))<=depth)break
      result.push(node)
    }
    return result
  }
  const before=find(),rows=!opening&&before?children(before):[]
  const focused=before?.contains(document.activeElement)
  render()
  const row=find()
  if(!row)return
  const timing={duration:350,easing:'cubic-bezier(.215,.61,.355,1)'}
  const button=row.querySelector('button')
  if(focused)button.focus({preventScroll:true})
  button.firstElementChild.animate([{transform:opening?'rotate(0deg)':'rotate(90deg)'},{transform:opening?'rotate(90deg)':'rotate(0deg)'}],timing)
  if(opening)rows.push(...children(row))
  if(!rows.length)return
  const group=document.createElement('div')
  group.className='fold-branch'
  group.append(...rows)
  if(!opening){
    group.inert=true
    group.setAttribute('aria-hidden','true')
    for(const item of group.querySelectorAll('[data-id]'))item.removeAttribute('data-id')
  }
  row.after(group)
  const folded={height:'0px',opacity:0},full={height:group.scrollHeight+'px',opacity:1}
  group.animate(opening?[folded,full]:[full,folded],timing).onfinish=()=>{
    if(opening)group.replaceWith(...rows)
    else group.remove()
  }
}

function glide(sidebar){
  const mark=document.createElement('div')
  mark.className='sidebar-glide'
  sidebar.prepend(mark)
  const hide=()=>mark.classList.remove('on')
  function follow(event){
    const button=event.target.closest('.page-row,.folder-row,.section-label,.sidebar-bottom button')
    if(!button||button.matches('[aria-current=true],:disabled'))return hide()
    const rect=button.getBoundingClientRect(),parent=sidebar.getBoundingClientRect()
    mark.style.transform='translate('+(rect.left-parent.left)+'px,'+(rect.top-parent.top)+'px)'
    mark.style.width=rect.width+'px'
    mark.style.height=rect.height+'px'
    mark.classList.add('on')
  }
  sidebar.addEventListener('pointerover',follow)
  sidebar.addEventListener('focusin',follow)
  sidebar.addEventListener('pointerleave',hide)
  sidebar.addEventListener('focusout',hide)
  sidebar.addEventListener('scroll',hide,true)
  sidebar.addEventListener('click',hide)
  sidebar.addEventListener('transitionstart',event=>{if(event.target===sidebar)hide()})
}
export function initSidebar(preferences, save) {
  const workspace=document.getElementById('workspace'),sidebar=document.getElementById('sidebar')
  const toggle=document.getElementById('sidebar-toggle'),pin=document.getElementById('sidebar-pin'),grip=document.getElementById('sidebar-resize')
  const menu=document.getElementById('sidebar-menu'),quickSearch=document.getElementById('sidebar-search')
  const sharedMenu=document.getElementById('shared-menu')
  const narrow=matchMedia('(max-width:680px)')
  let pinned=preferences.sidebarPinned,width=preferences.sidebarWidth
  let preview=false,drawer=false,over=false,dragging=false,timer

  function setWidth(value) {
    width=Math.max(206,Math.min(360,value))
    workspace.style.setProperty('--sidebar-width',width+'px')
  }
  function render() {
    clearTimeout(timer)
    const expanded=narrow.matches?drawer:pinned||preview
    workspace.classList.toggle('sidebar-collapsed',!expanded)
    workspace.classList.toggle('sidebar-pinned',pinned)
    workspace.classList.toggle('sidebar-preview',preview)
    workspace.classList.toggle('sidebar-open',drawer)
    const label=narrow.matches?(drawer?'ページ一覧を閉じる':'ページ一覧を表示'):
      pinned?'ページ一覧を折りたたむ':preview?'展開を固定':'ページ一覧を展開・固定'
    for(const button of [toggle,pin]){
      button.setAttribute('aria-expanded',String(expanded))
      button.setAttribute('aria-label',label)
      button.title=label
    }
    pin.hidden=!expanded
    iconButton(pin,preview?'pin':'collapse')
    if(!preview){
      const glyph=pin.querySelector('svg')
      glyph.setAttribute('viewBox','0 0 24 24')
      glyph.innerHTML='<path d="m12 5-7 7 7 7 M19 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>'
    }
    grip.hidden=!pinned||narrow.matches
  }
  function change(open) {
    preview=false
    if(narrow.matches)drawer=open
    else if(open!==pinned){pinned=open;save({sidebarPinned:pinned})}
    render()
  }
  const toggleOpen=()=>change(narrow.matches?!drawer:!pinned)
  toggle.onclick=toggleOpen
  toggle.ondblclick=()=>change(true)
  pin.onclick=toggleOpen
  document.getElementById('recovery-label').prepend(icon('undo'))
  document.getElementById('recent-label').prepend(icon('undo'))
  document.getElementById('pages-label').prepend(icon('list'))
  document.getElementById('shared-label').prepend(icon('link'))
  iconButton(document.getElementById('shared-add'),'plus')
  iconButton(document.getElementById('new-page-menu'),'plus')
  iconButton(quickSearch,'search')
  quickSearch.title='ページを検索（Ctrl+K）'
  glide(sidebar)
  sidebar.addEventListener('dblclick',event=>{
    if(!event.target.closest('button,input,a,[role=separator],.tree-row')){event.preventDefault();toggleOpen()}
  })
  narrow.addEventListener('change',()=>{drawer=preview=false;render()})

  // 子要素の間を移動しても計時を続け、手で閉じた直後は再進入まで開かない。
  // 一時表示は幅・固定設定を書き換えず、入力中やメニュー操作中は折りたたまない。
  function schedulePreview() {
    clearTimeout(timer)
    if(narrow.matches||pinned||over===preview||dragging||!menu.hidden||!sharedMenu.hidden)return
    timer=setTimeout(()=>{
      if(over&&document.querySelector('dialog[open]'))return
      preview=over
      render()
    },over?HOVER_DELAY:FOLD_DELAY)
  }
  for(const type of ['pointerenter','pointerleave'])sidebar.addEventListener(type,event=>{
    if(event.pointerType!=='mouse')return
    over=type==='pointerenter'
    schedulePreview()
  })
  sidebar.addEventListener('dragstart',()=>{dragging=true;clearTimeout(timer)})
  // 並べ替えでドラッグ元の行が置き換わり、dragendが届かない場合もある。
  function endDrag(){if(dragging){dragging=false;schedulePreview()}}
  document.addEventListener('drop',endDrag,true)
  document.addEventListener('dragend',endDrag)
  sidebar.addEventListener('contextmenu',event=>{
    if(event.target.closest('input'))return
    clearTimeout(timer)
    event.preventDefault();event.stopPropagation();menu.hidden=false
    menu.style.left=Math.min(event.clientX,innerWidth-200)+'px';menu.style.top=Math.min(event.clientY,innerHeight-menu.getBoundingClientRect().height-8)+'px'
  })
  for(const button of menu.querySelectorAll('button'))button.onclick=()=>{change(button.dataset.mode==='pinned');menu.hidden=true}
  menu.addEventListener('click',schedulePreview)
  sharedMenu.addEventListener('dismiss',schedulePreview)
  document.addEventListener('pointerdown',event=>{
    if(menu.contains(event.target)||sharedMenu.contains(event.target)||event.target.closest('.shared-dialog'))return
    if(!menu.hidden){menu.hidden=true;schedulePreview()}
    if(drawer&&!sidebar.contains(event.target)&&!toggle.contains(event.target))change(false)
  })
  document.addEventListener('keydown',event=>{
    if(event.key!=='Escape'||event.isComposing||event.defaultPrevented||!sharedMenu.hidden||document.querySelector('dialog[open]'))return
    if(!menu.hidden){menu.hidden=true;schedulePreview();return}
    if(preview||drawer){
      const trigger=drawer?toggle:quickSearch
      const restoreFocus=sidebar.contains(document.activeElement)
      change(false)
      if(restoreFocus)trigger.focus()
    }
  })
  grip.onpointerdown=event=>{
    event.preventDefault();grip.setPointerCapture(event.pointerId);workspace.classList.add('sidebar-resizing')
    const start=event.clientX,original=width
    grip.onpointermove=move=>setWidth(original+move.clientX-start)
    grip.onpointerup=()=>{grip.onpointermove=null;workspace.classList.remove('sidebar-resizing');save({sidebarWidth:width})}
    grip.onpointercancel=grip.onpointerup
  }
  grip.onkeydown=event=>{if(['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();setWidth(width+(event.key==='ArrowRight'?10:-10));save({sidebarWidth:width})}}
  setWidth(width||236)
  render()
  return {
    show(){change(true)},
    closeDrawer(){if(drawer)change(false)},
    apply(value){pinned=value.sidebarPinned;preview=false;setWidth(value.sidebarWidth||236);render()}
  }
}
