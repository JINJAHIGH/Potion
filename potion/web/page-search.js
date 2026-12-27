import {icon,iconButton} from './icons.js'

const byId=id=>document.getElementById(id)
const normalize=value=>value.normalize('NFKC').trim().toLocaleLowerCase('ja')
function when(time){
  if(!time)return '最近開いたページ'
  const today=new Date()
  for(const [days,label] of [[0,'今日'],[1,'昨日'],[7,'過去7日間'],[30,'過去30日間']]){
    const start=new Date(today.getFullYear(),today.getMonth(),today.getDate()-days)
    if(time>=start.getTime())return label
  }
  return '以前'
}

export function initPageSearch({pages,preferences,recentFiles,open,reopen,titleFor,path,shared}){
  const dialog=byId('page-search'),input=byId('search'),list=byId('page-search-results'),status=byId('search-status')
  const close=byId('search-dismiss'),trigger=byId('sidebar-search')
  iconButton(close,'close')
  input.before(icon('search'))
  let results=[],cursor=-1,timer,session=0,loading=false,scanned=false,failed=false
  // 同じ検索中はタイトルとフォルダのパスをキー入力ごとに引き直さない。
  const cache=new Map()
  let refreshTimer
  function toEntry(page){
    const {id,icon}=page
    if(!cache.has(id))cache.set(id,{id,icon,title:titleFor(id),path:path(id).join(' / '),open:()=>open(id)})
    return cache.get(id)
  }
  function select(index,scroll=true){
    if(!results.length)return
    list.querySelector('[aria-selected=true]')?.setAttribute('aria-selected','false')
    cursor=(index+results.length)%results.length
    const row=results[cursor].button
    input.setAttribute('aria-activedescendant',row.id)
    row.setAttribute('aria-selected','true')
    if(scroll)row.scrollIntoView({block:'nearest'})
  }
  function choose(entry){
    if(!entry)return
    dialog.close()
    entry.open()
  }
  function render(retain=false){
    const query=normalize(input.value),previous=retain?results[cursor]?.id:null
    const terms=query.split(/\s+/)
    const favorites=new Set(preferences.favorites||[])
    const recent=preferences.keepHistory===false?[]:preferences.recentPages||[]
    const local=new Map(),requested=new Set([...recent,...favorites])
    for(const page of pages()){
      if(page.invalid||page.pending||(!query&&!requested.has(page.id)))continue
      local.set(page.id,toEntry(page))
    }
    for(const id of recent){
      const file=recentFiles.get(id)
      if(file)local.set(id,{id,title:file.filename,path:'外部ファイル',open:()=>reopen(id)})
    }
    const heading=text=>{
      const label=document.createElement('div')
      label.className='search-heading'
      label.textContent=text
      label.setAttribute('role','presentation')
      fragment.append(label)
    }
    const fragment=document.createDocumentFragment()
    results=[]
    const seen=new Set()
    function add(entry,section){
      if(!entry||seen.has(entry.id))return
      if(query){
        const target=normalize(entry.title+' '+entry.path)
        if(!terms.every(term=>target.includes(term)))return
      }
      if(results.at(-1)?.section!==section)heading(section)
      seen.add(entry.id)
      const index=results.length
      const button=document.createElement('button')
      button.type='button';button.tabIndex=-1
      button.id='search-option-'+index
      button.setAttribute('role','option')
      button.setAttribute('aria-selected','false')
      button.title=[entry.title,entry.path].filter(Boolean).join(' · ')
      const glyph=entry.icon?document.createElement('span'):icon(entry.id.startsWith('shared:')?'globe':'file')
      if(entry.icon)glyph.textContent=entry.icon
      glyph.classList.add('search-symbol')
      const text=document.createElement('span')
      text.textContent=entry.title
      button.append(glyph,text)
      if(entry.path){
        const detail=document.createElement('small')
        detail.textContent=entry.path
        button.append(detail)
      }
      if(favorites.has(entry.id)){
        const star=document.createElement('i')
        star.textContent='★';star.setAttribute('aria-label','お気に入り')
        button.append(star)
      }
      button.onpointermove=()=>{if(cursor!==index)select(index,false)}
      button.onmousedown=event=>event.preventDefault()
      button.onclick=()=>choose(entry)
      fragment.append(button)
      results.push({id:entry.id,button,open:entry.open,section})
    }
    if(query){
      for(const entry of local.values())add(entry,'ページ')
      for(const entry of shared.searchEntries())add(entry,'共有ページ')
    }else{
      for(const id of recent)add(local.get(id),when(preferences.recentOpened?.[id]))
      const team=new Map(shared.searchEntries().map(entry=>[entry.id,entry]))
      for(const id of favorites)add(local.get(id)||team.get(id),'お気に入り')
      if(!results.length)for(const page of pages())if(!page.invalid&&!page.pending)add(toEntry(page),'ページ')
    }
    const pending=pages().some(p=>p.pending)
    if(!results.length)heading(loading?'共有ページを検索中…':pending?'ページ名を読み込んでいます…':query?'一致するページはありません':'ページはありません')
    list.replaceChildren(fragment)
    if(!retain)list.scrollTop=0
    input.removeAttribute('aria-activedescendant')
    select(Math.max(0,results.findIndex(r=>r.id===previous)))
    status.textContent=query&&loading?'共有ページを検索中…':query&&failed?'一部の共有先を取得できません':results.length+'件'
  }
  function search(){
    clearTimeout(timer)
    render()
    if(!normalize(input.value)||loading||scanned)return
    // NASの本文は読まない。未取得のワークスペース一覧だけを入力が落ち着いてから順番に取得する。
    const current=session
    timer=setTimeout(async()=>{
      const active=()=>dialog.open&&current===session&&!!normalize(input.value)
      if(!active())return
      loading=true
      render(true)
      const error=await shared.loadSearch(active)
      if(current!==session)return
      failed=error
      loading=false
      scanned=active()
      if(dialog.open)render(true)
    },220)
  }
  function show(){
    if(dialog.open){input.focus();input.select();return}
    if(document.querySelector('dialog[open]')||window.noteEditor?.view.composing)return
    session++
    cache.clear()
    input.value=''
    loading=scanned=failed=false
    dialog.showModal()
    input.focus()
    render()
  }
  input.oninput=search
  input.onkeydown=event=>{
    if(event.isComposing||event.keyCode===229)return
    if(event.key==='ArrowDown')select(cursor+1)
    else if(event.key==='ArrowUp')select(cursor-1)
    else if(event.key==='Enter')choose(results[cursor])
    else return
    event.stopPropagation()
    event.preventDefault()
  }
  close.onclick=()=>dialog.close()
  dialog.onclose=()=>{
    if(dialog.open)return
    clearTimeout(timer)
    clearTimeout(refreshTimer);refreshTimer=null;cache.clear()
    session++
    results=[];list.replaceChildren();input.value=''
  }
  dialog.onpointerdown=event=>{
    if(event.target!==dialog)return
    const r=dialog.getBoundingClientRect()
    if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)dialog.close()
  }
  trigger.onclick=show
  window.addEventListener('potion-search',show)
  window.addEventListener('keydown',event=>{
    if(!event.ctrlKey||event.altKey||event.shiftKey||event.key.toLowerCase()!=='k')return
    event.preventDefault()
    event.stopImmediatePropagation()
    if(!event.repeat&&!event.isComposing&&event.keyCode!==229)show()
  },true)
  // 起動直後に検索を開いた場合も、一覧の取得が進むたびに候補を補う。
  return ()=>{
    if(!dialog.open||refreshTimer)return
    refreshTimer=setTimeout(()=>{
      refreshTimer=null
      cache.clear()
      if(dialog.open)render(true)
    },150)
  }
}
