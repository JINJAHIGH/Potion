import {iconButton} from './icons.js'
export function initSidebar(preferences, save) {
  const workspace=document.getElementById('workspace'),sidebar=document.getElementById('sidebar')
  const toggle=document.getElementById('sidebar-toggle'),pin=document.getElementById('sidebar-pin'),grip=document.getElementById('sidebar-resize')
  let pinned=preferences.sidebarPinned,expanded=pinned,width=preferences.sidebarWidth,timer
  const narrow=()=>matchMedia('(max-width:680px)').matches
  function render() {
    workspace.style.setProperty('--sidebar-width',width+'px')
    workspace.classList.toggle('sidebar-collapsed',!expanded)
    workspace.classList.toggle('sidebar-pinned',pinned)
    if(narrow())workspace.classList.toggle('sidebar-open',expanded)
    toggle.setAttribute('aria-expanded',String(expanded))
    toggle.title=!expanded?'ダブルクリックでページ一覧を展開・固定':!pinned?'ページ一覧を固定':'ページ一覧を折りたたむ'
    iconButton(pin,pinned?'collapse':'pin',pinned?'折りたたむ':'展開を固定')
    if(pinned){const glyph=pin.querySelector('svg');glyph.setAttribute('viewBox','0 0 24 24');glyph.innerHTML='<path d="m14 5-7 7 7 7 M21 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>'}
    pin.setAttribute('aria-label',pin.title);grip.hidden=!pinned
  }
  function change(mode) {
    clearTimeout(timer);pinned=mode==='pinned';expanded=mode!=='closed'
    save({sidebarPinned:pinned});render()
  }
  toggle.onclick=()=>{if(expanded)change('closed')}
  toggle.ondblclick=()=>change('pinned')
  pin.onclick=()=>change(pinned?'closed':'pinned')
  sidebar.addEventListener('dblclick',event=>{if(!event.target.closest('button,input,a,[role=separator],.tree-row')){event.preventDefault();change(expanded?'closed':'pinned')}})
  const menu=document.getElementById('sidebar-menu')
  sidebar.addEventListener('contextmenu',event=>{
    if(event.target.closest('input'))return
    event.preventDefault();event.stopPropagation();menu.hidden=false
    menu.style.left=Math.min(event.clientX,innerWidth-200)+'px';menu.style.top=Math.min(event.clientY,innerHeight-menu.getBoundingClientRect().height-8)+'px'
  })
  for(const button of menu.querySelectorAll('button'))button.onclick=()=>{change(button.dataset.mode);menu.hidden=true}
  document.addEventListener('pointerdown',event=>{if(!menu.contains(event.target))menu.hidden=true})
  document.addEventListener('keydown',event=>{if(event.key==='Escape')menu.hidden=true})
  grip.onpointerdown=event=>{
    event.preventDefault();grip.setPointerCapture(event.pointerId);workspace.classList.add('sidebar-resizing')
    const start=event.clientX,original=width
    grip.onpointermove=move=>{width=Math.max(206,Math.min(360,original+move.clientX-start));render()}
    grip.onpointerup=()=>{grip.onpointermove=null;workspace.classList.remove('sidebar-resizing');save({sidebarWidth:width})}
    grip.onpointercancel=grip.onpointerup
  }
  grip.onkeydown=event=>{if(['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();width=Math.max(206,Math.min(360,width+(event.key==='ArrowRight'?10:-10)));render();save({sidebarWidth:width})}}
  if(narrow())expanded=false
  render()
  return {apply(value){pinned=value.sidebarPinned;expanded=pinned;width=value.sidebarWidth||236;render()}}
}
