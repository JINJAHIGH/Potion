import {icon} from './icons.js'

// 1 − (1 − t)³。ハイライトとタブの両端を同じ割合で動かし、行き過ぎを防ぐ。
const easing='cubic-bezier(.333333,1,.666667,1)'
const folded={opacity:0,maskSize:'0% 100%'},open={opacity:1,maskSize:'100% 100%'}
const reduced=matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)')
const tabColumns=(available,width)=>Math.max(1,Math.floor((available+3)/(width+3)))

export function createTabStrip(list,{select,close,bind,titleFor,info,dirty}){
  const items=new Map(),leaving=new Map()
  let order=[],selected=-1,columns=0,rows=2
  function setRows(value=2){
    if(value===rows)return
    rows=value
    list.style.setProperty('--tab-rows',rows)
    layout(selected,true,true)
  }
  function layout(index,quiet=false,rowsChanged=false){
    // 幅を少し詰めても収まらない場合だけ、設定した行数の中で縦に送る。
    const needed=Math.ceil(order.length/rows)
    const scrollable=needed>tabColumns(list.offsetWidth,112)
    list.classList.toggle('tab-scrollable',scrollable)
    const width=list.clientWidth
    const count=Math.max(tabColumns(width,160),Math.min(tabColumns(width,112),needed))
    if(!rowsChanged&&columns===count&&selected===index)return
    // ウィンドウや固定サイドバーの幅に合わせて折り返すときは即座に追従する。
    list.classList.toggle('tab-glide',!quiet&&columns===count&&selected>=0)
    columns=count;selected=index
    list.style.setProperty('--tab-columns',columns)
    list.toggleAttribute('data-selected',index>=0)
    list.style.setProperty('--tab-column',index%columns)
    list.style.setProperty('--tab-row',Math.floor(index/columns))
    if(scrollable&&index>=0){
      const item=items.get(order[index]),top=item.offsetTop,bottom=top+item.offsetHeight
      if(top<list.scrollTop||bottom>list.scrollTop+list.clientHeight){
        list.classList.remove('tab-glide')
        list.scrollTop=top<list.scrollTop?top:bottom-list.clientHeight
      }
    }
  }
  new ResizeObserver(()=>layout(selected)).observe(list)
  function create(tab){
    const {id}=tab,item=document.createElement('div')
    item.className='document-tab';item.dataset.id=id
    const button=document.createElement('button');button.className='tab-select';button.id='tab-'+id
    button.setAttribute('role','tab');button.setAttribute('aria-controls','paper')
    button.onclick=()=>select(id)
    const state=document.createElement('span');state.className='tab-state'
    state.onclick=button.onclick
    const exit=document.createElement('button');exit.className='tab-close';exit.append(icon('close'))
    // ×を押したまま動かしても、親タブのドラッグや本文からのフォーカス移動を始めない。
    exit.onmousedown=event=>{if(event.button===0)event.preventDefault()}
    exit.onclick=()=>close(id)
    item.onauxclick=event=>{if(event.button===1){event.preventDefault();close(id)}}
    if(tab.external)item.classList.add('external-tab')
    item.append(button,state,exit)
    items.set(id,item)
    return item
  }
  function update(item,tab,current){
    const [button,state,exit]=item.children,active=tab.id===current
    if(!tab.external&&!tab.shared&&!item.draggable)bind(item,tab.id)
    const title=titleFor(tab.id),glyph=info(tab.id).icon||''
    if(button.title!==title||button.dataset.icon!==glyph||button.hasAttribute('data-locked')!==!!tab.protected){
      button.title=title;button.dataset.icon=glyph;button.toggleAttribute('data-locked',!!tab.protected)
      button.replaceChildren(...(tab.protected?['🔒 ']:[]),glyph?glyph+' ':icon(tab.shared?'person':'file'),title)
      exit.setAttribute('aria-label',title+'のタブを閉じる')
    }
    if(button.getAttribute('aria-selected')!==String(active)){
      button.setAttribute('aria-selected',String(active));button.tabIndex=active?0:-1
      exit.title=active?'タブを閉じる (Ctrl+W)':'タブを閉じる'
    }
    const symbol=tab.error?'!':tab.saving?'◌':dirty(tab)?'●':''
    if(state.textContent!==symbol){
      state.textContent=symbol
      state.title=tab.error?'保存に失敗':tab.saving?'保存中':symbol?'未保存の変更':''
    }
    item.classList.toggle('tab-moving',!!tab.moving)
  }
  function appearance(item){
    const style=getComputedStyle(item)
    return {opacity:style.opacity,maskSize:style.maskSize}
  }
  function reveal(item,from,to,duration){
    item.style.maskImage='linear-gradient(black,black)'
    const effect=item.animate([from,to],{duration,easing})
    effect.onfinish=()=>item.style.removeProperty('mask-image')
    return effect
  }
  function remove(id,rect){
    const item=items.get(id)
    items.delete(id)
    // 閉じた瞬間に操作と読み上げの対象から外す。表示だけを短く残す。
    if(rect&&!item.firstChild.hasAttribute('data-locked')){
      const label=document.createElement('span'),base=list.getBoundingClientRect()
      label.className='tab-leaving';label.setAttribute('aria-hidden','true')
      Object.assign(label.style,{left:rect.left-base.left+'px',top:rect.top-base.top+list.scrollTop+'px',width:rect.width+'px'})
      label.append(...item.firstChild.childNodes)
      list.append(label);leaving.set(id,label)
      reveal(label,appearance(item),folded,155).onfinish=()=>{label.remove();if(leaving.get(id)===label)leaving.delete(id)}
    }
    item.remove()
  }
  function render(tabs,current,quiet){
    const visible=[...tabs.values()].filter(tab=>!tab.deleting),ids=visible.map(tab=>tab.id)
    const changed=ids.length!==order.length||ids.some((id,i)=>order[i]!==id)
    const animate=changed&&order.length&&!quiet&&!document.hidden&&!reduced.matches&&!document.body.classList.contains('no-motion')
    // 入力や保存通知では同じボタンを更新する。移動中なら今の表示位置からつなぐ。
    const before=new Map()
    if(animate)for(const [id,item] of items)before.set(id,item.getBoundingClientRect())
    if(changed)for(const id of order)if(!tabs.has(id)||tabs.get(id).deleting)remove(id,before.get(id))
    visible.forEach((tab,i)=>{
      const item=items.get(tab.id)||create(tab)
      if(changed&&list.children[i]!==item)list.insertBefore(item,list.children[i]||null)
      update(item,tab,current)
    })
    const index=ids.indexOf(current)
    order=ids
    if(changed||selected!==index)layout(index,quiet)
    if(!changed)return
    for(const id of ids){
      const item=items.get(id),old=before.get(id),label=leaving.get(id)
      const from=label?appearance(label):folded
      if(label){label.remove();leaving.delete(id)}
      item.slide?.cancel()
      if(!animate)continue
      if(!old){reveal(item,from,open,195);continue}
      const rect=item.getBoundingClientRect(),x=old.left-rect.left,y=old.top-rect.top
      if(x||y)item.slide=item.animate([{transform:`translate(${x}px,${y}px)`},{transform:'none'}],{duration:160,easing})
    }
  }
  return {render,setRows}
}
