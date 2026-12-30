import {icon} from './icons.js'

// 1 − (1 − t)³。ハイライトとタブの両端を同じ割合で動かし、行き過ぎを防ぐ。
const easing='cubic-bezier(.333333,1,.666667,1)'
const folded={opacity:0,maskSize:'0% 100%'},open={opacity:1,maskSize:'100% 100%'}
const reduced=matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)')
const tabColumns=(available,width)=>Math.max(1,Math.floor((available+3)/(width+3)))

export function createTabStrip(list,{select,close,bind,titleFor,info,dirty}){
  const items=new Map(),leaving=new Map()
  // タブバーを隠している間も、開いたページに戻れるよう一覧を残す。
  const picker=document.createElement('select')
  picker.id='tab-picker'
  picker.setAttribute('aria-label','開いているタブ')
  picker.onchange=()=>select(picker.value)
  list.after(picker)
  let order=[],selected=-1,columns=0,rows=2,vertical=false
  let hoverTimer
  function expandLater(open){
    clearTimeout(hoverTimer)
    if(!list.classList.contains('compact'))return
    hoverTimer=setTimeout(()=>list.classList.toggle('expanded',open),open?300:1000)
  }
  list.addEventListener('pointerenter',()=>expandLater(true))
  list.addEventListener('pointerleave',()=>expandLater(false))
  function setRows(value=2){
    rows=value
    if(document.body.classList.contains('hide-tabs'))updatePicker()
    else if(picker.length)picker.replaceChildren()
    layout(selected,true)
  }
  function layout(index,quiet=false){
    vertical=document.body.classList.contains('vertical-tabs')
    list.setAttribute('aria-orientation',vertical?'vertical':'horizontal')
    const compact=vertical&&(document.body.classList.contains('compact-tabs')||matchMedia('(max-width:820px)').matches)
    if(list.classList.contains('compact')!==compact){
      list.classList.toggle('compact',compact)
      list.classList.remove('expanded')
      clearTimeout(hoverTimer)
      if(compact&&list.matches(':hover'))expandLater(true)
    }
    // 表示する行数そのものを制限し、各行の枚数の差を1枚以内にする。
    const natural=vertical?1:tabColumns(list.clientWidth,160)
    const lines=Math.max(1,Math.min(vertical?order.length:rows,Math.ceil(order.length/natural)))
    const perLine=Math.floor(order.length/lines),extra=order.length%lines
    const count=Math.max(lines===1?natural:1,Math.ceil(order.length/lines))
    const scrollable=!vertical&&count>tabColumns(list.clientWidth,88)
    list.classList.toggle('tab-scrollable',scrollable)
    list.classList.toggle('tab-glide',!quiet&&columns===count&&selected>=0)
    columns=count;selected=index
    list.style.setProperty('--tab-columns',columns)
    list.toggleAttribute('data-selected',index>=0)
    let i=0
    for(let row=0;row<lines;row++){
      const length=perLine+(row<extra?1:0)
      for(let col=0;col<length;col++,i++){
        const item=items.get(order[i])
        item.style.gridArea=`${row+1} / ${col+1}`
        if(i===index){
          list.style.setProperty('--tab-column',col)
          list.style.setProperty('--tab-row',row)
        }
      }
    }
    if((scrollable||vertical)&&index>=0){
      const item=items.get(order[index])
      const start=vertical?item.offsetTop:item.offsetLeft
      const end=start+(vertical?item.offsetHeight:item.offsetWidth)
      const position=vertical?list.scrollTop:list.scrollLeft,size=vertical?list.clientHeight:list.clientWidth
      if(start<position||end>position+size){
        list.classList.remove('tab-glide')
        list[vertical?'scrollTop':'scrollLeft']=start<position?start:end-size
      }
    }
  }
  new ResizeObserver(()=>layout(selected,true)).observe(list)
  list.addEventListener('wheel',event=>{
    if(!list.classList.contains('tab-scrollable')||event.ctrlKey||event.shiftKey||event.deltaX||!event.deltaY)return
    event.preventDefault()
    list.scrollLeft+=event.deltaY*(event.deltaMode===1?32:event.deltaMode===2?list.clientWidth:1)
  },{passive:false})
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
    if(tab.temporary)item.classList.add('temporary-tab')
    item.append(button,state,exit)
    items.set(id,item)
    return item
  }
  function update(item,tab,current){
    const [button,state,exit]=item.children,active=tab.id===current
    if(!tab.external&&!tab.shared&&!tab.temporary&&!item.draggable)bind(item,tab.id)
    const title=titleFor(tab.id),glyph=info(tab.id).icon||''
    if(button.title!==title||button.dataset.icon!==glyph||button.hasAttribute('data-locked')!==!!tab.protected){
      button.title=title;button.dataset.icon=glyph;button.toggleAttribute('data-locked',!!tab.protected)
      button.replaceChildren(...(tab.protected?['🔒 ']:[]),tab.recovery?icon('undo'):tab.temporary?icon('private'):glyph?glyph+' ':icon(tab.shared?'person':'file'),title)
      if(tab.temporary)button.setAttribute('aria-label',title+(tab.recovery?'（保護データ）':'（一時ページ）'))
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
    if(rect&&!item.classList.contains('temporary-tab')&&!item.firstChild.hasAttribute('data-locked')){
      const label=document.createElement('span'),base=list.getBoundingClientRect()
      label.className='tab-leaving';label.setAttribute('aria-hidden','true')
      Object.assign(label.style,{left:rect.left-base.left+list.scrollLeft+'px',top:rect.top-base.top+list.scrollTop+'px',width:rect.width+'px'})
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
    if(document.body.classList.contains('hide-tabs'))updatePicker()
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
  function updatePicker(){
    const entries=order.map((id,i)=>[(i+1)+' / '+order.length+'　'+items.get(id).firstChild.title,id])
    if(entries.length!==picker.length||entries.some(([name,id],i)=>picker.options[i].textContent!==name||picker.options[i].value!==id))
      picker.replaceChildren(...entries.map(([name,id])=>new Option(name,id)))
    picker.selectedIndex=order.findIndex(id=>items.get(id).firstChild.getAttribute('aria-selected')==='true')
  }
  return {render,setRows}
}
