import {v17 as closeHistory,v16 as TextSelection} from './vendor.js'
import {clipboardBlocks,copyType,plainPaste} from './clipboard.js'

const isList=node=>['bulletList','orderedList','taskList'].includes(node.type.name)

// 選択はドラッグを始めた本文領域の兄弟に限定する。baseは領域の内容開始位置。
function scopeAt(doc,pos){
  const at=doc.resolve(pos)
  for(let d=at.depth;d>0;d--){
    if(['detailsContent','callout','column'].includes(at.node(d).type.name))return at.start(d)
  }
  return 0
}
function rowsAt(doc,base){
  return rowsOf(doc.resolve(base).parent.content.content,base)
}
function rowsOf(nodes,base=0){
  const rows=[]
  let pos=base
  for(const node of nodes){
    if(isList(node)){
      node.forEach((child,offset,index)=>rows.push({node:child,pos:pos+offset+1,list:node,index}))
    }else rows.push({node,pos})
    pos+=node.nodeSize
  }
  return rows
}
function blocksOf(rows){
  const blocks=[]
  for(let i=0;i<rows.length;){
    const {node,list,index}=rows[i]
    if(!list){blocks.push(node);i++;continue}
    const items=[]
    while(rows[i]?.list===list)items.push(rows[i++].node)
    const attrs={...list.attrs}
    if(list.type.name==='orderedList')attrs.start+=index
    blocks.push(items.length===list.childCount&&items.every((item,n)=>item===list.child(n))
      ?list:list.type.createChecked(attrs,items))
  }
  return blocks
}
function editableStart(rows){
  if(rows[0]?.node.type.name!=='pageTitle')return 0
  return rows[1]?.node.type.name==='tableOfContents'?2:1
}
function rowAt(rows,pos){
  return rows.findLastIndex(row=>row.pos<=pos)
}
// 変更のない前後はそのままにし、1回の「元に戻す」で全体を戻せるようにする。
function replaceRows(tr,base,rows){
  const doc=tr.doc.resolve(base).parent
  const blocks=blocksOf(rows)
  if(!blocks.length||(!base&&blocks.length===editableStart(rows)))blocks.push(doc.type.schema.nodes.paragraph.create())
  doc.type.createChecked(doc.attrs,blocks)
  let start=0,end=doc.childCount,last=blocks.length,from=base,to=base+doc.content.size
  while(start<end&&doc.child(start)===blocks[start])from+=blocks[start++].nodeSize
  while(end>start&&last>start&&doc.child(end-1)===blocks[last-1]){
    to-=blocks[--last].nodeSize;end--
  }
  tr.replaceWith(from,to,blocks.slice(start,last))
}
function rewrite(editor,rows,cursor,base){
  const tr=editor.state.tr
  replaceRows(tr,base,rows)
  tr.doc.check()
  const updated=rowsAt(tr.doc,base)
  const anchor=updated[Math.min(cursor,updated.length-1)]
  tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(anchor.pos+1,tr.doc.content.size))))
  editor.view.dispatch(closeHistory(tr))
}

export function blockSelection({getEditor,getAssets,closeMenu,notify,showHandle}){
  const scroll=document.getElementById('scroll')
  const layer=document.createElement('div'),box=document.createElement('div')
  layer.className='block-layer';box.className='block-marquee';box.hidden=true
  layer.setAttribute('aria-hidden','true')
  scroll.append(layer);document.body.append(box)
  let selected,drag,frame,clipboard
  function clear(){
    selected=null
    layer.replaceChildren()
    document.body.classList.remove('has-blocks')
  }
  function active(){
    if(!selected)return false
    const editor=getEditor()
    if(editor!==selected.editor||editor.state.doc!==selected.doc||!editor.isEditable){clear();return false}
    return true
  }
  function render(){
    if(!active())return
    const {editor,rows,start,end,base}=selected
    const rect=scroll.getBoundingClientRect(),body=editor.view.dom.getBoundingClientRect()
    const fragment=document.createDocumentFragment()
    for(const row of rows.slice(start,end)){
      const dom=editor.view.nodeDOM(row.pos)
      if(!dom)continue
      const r=dom.getBoundingClientRect()
      const tint=document.createElement('div')
      tint.className='block-target'
      Object.assign(tint.style,{top:r.top-rect.top+scroll.scrollTop+1+'px',height:Math.max(2,r.height-2)+'px',
        left:(base?r:body).left-rect.left-5+'px',width:(base?r:body).width+10+'px'})
      fragment.append(tint)
    }
    layer.replaceChildren(fragment)
  }
  const observer=new ResizeObserver(render)
  observer.observe(document.getElementById('editor'))
  window.addEventListener('resize',render)
  function select(editor,rows,start,end,base){
    selected={editor,doc:editor.state.doc,rows,start,end,base}
    document.body.classList.add('has-blocks')
    render()
  }
  function contains(pos){
    if(!active())return false
    const {rows,start,end}=selected
    const index=rowAt(rows,pos)
    return index>=start&&index<end&&pos<rows[index].pos+rows[index].node.nodeSize
  }
  function measure(base){
    if(drag.cache.has(base))return drag.cache.get(base)
    const editor=getEditor(),rows=rowsAt(editor.state.doc,base)
    const top=scroll.getBoundingClientRect().top-scroll.scrollTop
    const bounds=rows.map(row=>{
      const r=editor.view.nodeDOM(row.pos).getBoundingClientRect()
      return {top:r.top-top,bottom:r.bottom-top}
    })
    const area={editor,rows,bounds,base}
    drag.cache.set(base,area)
    return area
  }
  function sweep(){
    frame=0
    if(!drag?.started)return
    const {editor,x,y,origin,left}=drag
    const r=scroll.getBoundingClientRect()
    const speed=y<r.top+30?-Math.ceil((r.top+30-y)/2):y>r.bottom-30?Math.ceil((y-r.bottom+30)/2):0
    const old=scroll.scrollTop
    if(speed)scroll.scrollTop+=Math.max(-24,Math.min(24,speed))
    if(scroll.scrollTop!==old)frame=requestAnimationFrame(sweep)
    const current=y-r.top+scroll.scrollTop
    const a=Math.min(origin,current),b=Math.max(origin,current)
    const top=Math.max(r.top,a+r.top-scroll.scrollTop)
    Object.assign(box.style,{top:top+'px',left:Math.min(left,x)+'px',width:Math.abs(x-left)+'px',
      height:Math.max(0,Math.min(r.bottom,b+r.top-scroll.scrollTop)-top)+'px'})
    // 余白からでも、見出しを含まない範囲は一番内側の本文で判定する。
    let area=measure(drag.base)
    while(true){
      const {rows,bounds,base}=area
      const start=bounds.findIndex((item,i)=>i>=editableStart(rows)&&item.bottom>=a)
      const end=bounds.findLastIndex(item=>item.top<=b)+1
      if(start<0||end<=start){clear();return}
      const row=rows[start]
      if(end===start+1&&row.node.type.name==='details'&&row.node.attrs.open){
        const children=measure(row.pos+2+row.node.firstChild.nodeSize)
        const summary=editor.view.nodeDOM(row.pos+1).getBoundingClientRect()
        if(a>=summary.bottom-r.top+scroll.scrollTop&&children.bounds.some(item=>item.bottom>=a&&item.top<=b)){
          area=children
          continue
        }
      }
      if(base!==selected?.base||start!==selected?.start||end!==selected?.end)select(editor,rows,start,end,base)
      break
    }
  }
  function stop(){
    if(!drag)return
    cancelAnimationFrame(frame);frame=0
    const {id}=drag
    drag=null
    if(scroll.hasPointerCapture(id))scroll.releasePointerCapture(id)
    document.body.classList.remove('selecting-blocks')
    box.hidden=true
  }
  function reset(){stop();clear()}
  document.addEventListener('pointerdown',event=>{
    if(event.target.closest('.block-panel,#handles'))return
    if(event.button===2&&scroll.contains(event.target))return
    reset()
    if(event.button!==0||event.pointerType==='touch'||!scroll.contains(event.target))return
    const editor=getEditor()
    if(!editor?.isEditable||editor.view.composing||event.target.closest('button,input,textarea,a,select,dialog,.columns-tools,.tableWrapper,.code-block,.image-block'))return
    const r=editor.view.dom.getBoundingClientRect(),pane=scroll.getBoundingClientRect()
    const x=event.clientX,y=event.clientY
    if(x>=pane.left+scroll.clientWidth||y<r.top||y>r.bottom+40)return
    // 行末の余白からも開始できる。文字の上から始めた場合は通常の文字選択に任せる。
    let caret
    const selector='[data-type=detailsContent],.callout-body,.potion-column'
    let area=event.target.closest(selector)
    // 余白から始めても、その高さに見えているトグル本文の行を選ぶ。
    if(x<r.left||x>r.right){
      const edge=x<r.left?r.left+2:r.right-2
      const hit=document.elementFromPoint(edge,y)
      const parent=hit?.closest('[data-type=details],.note-callout')
      if(parent){
        for(const body of parent.querySelectorAll('[data-type=detailsContent],.callout-body')){
          const rect=body.getBoundingClientRect()
          if(rect.top<=y&&y<rect.bottom&&!body.closest('.potion-column'))area=body
        }
      }
    }
    if(x>=r.left&&x<=r.right&&event.target!==editor.view.dom){
      const line=event.target.closest('p,h1,h2,h3,h4,h5,h6')
      if(!line&&(!event.target.closest('[data-type=details]')||event.target.closest('summary')))return
      if(line){
        if(line.classList.contains('page-title')||!line.textContent&&!area)return
        const range=document.createRange()
        range.selectNodeContents(line)
        const textRects=[...range.getClientRects()].filter(rect=>rect.top<=y&&rect.bottom>=y)
        if(line.textContent&&(!textRects.length||textRects.some(rect=>x<rect.right+10)))return
        caret=editor.view.posAtCoords({left:x,top:y})?.pos
      }
    }
    closeMenu()
    event.preventDefault()
    while(area?.matches('[data-type=detailsContent]'))area=area.parentElement.closest(selector)
    const base=area?scopeAt(editor.state.doc,editor.view.posAtDOM(area,0)):0
    drag={base,cache:new Map(),left:x,origin:y-pane.top+scroll.scrollTop,initial:y,id:event.pointerId,caret}
    scroll.setPointerCapture(event.pointerId)
  },true)
  scroll.addEventListener('pointermove',event=>{
    if(!drag||event.pointerId!==drag.id)return
    if(!drag.started){
      if(Math.hypot(event.clientX-drag.left,event.clientY-drag.initial)<5)return
      Object.assign(drag,measure(drag.base),{started:true})
      const {editor}=drag
      if(!editor.state.selection.empty)editor.commands.setTextSelection(editor.state.selection.from)
      editor.view.focus()
      document.body.classList.add('selecting-blocks')
      for(const id of ['handles','bubble','table-tools'])document.getElementById(id).hidden=true
      box.hidden=false
    }
    drag.x=event.clientX;drag.y=event.clientY
    if(!frame)frame=requestAnimationFrame(sweep)
  })
  scroll.addEventListener('pointerup',event=>{
    if(!drag||event.pointerId!==drag.id)return
    if(drag.started){
      drag.x=event.clientX;drag.y=event.clientY
      cancelAnimationFrame(frame);sweep()
      if(selected){
        const {rows,end,editor}=selected
        stop()
        showHandle(editor.view.nodeDOM(rows[end-1].pos),event.clientX,event.clientY)
        return
      }
    }else if(drag.caret!=null){
      getEditor().commands.setTextSelection(drag.caret)
      getEditor().view.focus()
    }
    stop()
  })
  scroll.addEventListener('pointercancel',event=>{if(drag?.id===event.pointerId)reset()})
  window.addEventListener('blur',()=>{if(drag)reset()})
  scroll.addEventListener('lostpointercapture',event=>{if(drag?.id===event.pointerId)reset()})

  function picked(){
    const {rows,start,end}=selected
    return rows.slice(start,end)
  }
  function change(action){
    if(!active())return
    const {editor,rows,start,end,base}=selected
    const next=rows.slice(),items=picked()
    let at=start
    if(action!=='duplicate')next.splice(start,items.length)
    if(action==='duplicate')at=end
    if(action==='up')at--
    if(action==='down')at++
    if((at<editableStart(rows)&&action!=='delete')||at>next.length)return
    if(action!=='delete')next.splice(at,0,...items)
    clear()
    rewrite(editor,next,at,base)
    if(action!=='delete')select(editor,rowsAt(editor.state.doc,base),at,at+items.length,base)
    editor.view.focus()
  }
  function color(mark,hex){
    if(!active())return
    const {editor,rows,start,end,base}=selected
    const from=rows[start].pos,last=rows[end-1],to=last.pos+last.node.nodeSize
    const type=editor.schema.marks[mark]
    const tr=editor.state.tr.removeMark(from,to,type)
    if(hex)tr.addMark(from,to,type.create({color:hex}))
    editor.view.dispatch(closeHistory(tr))
    select(editor,rowsAt(editor.state.doc,base),start,end,base)
    editor.view.focus()
  }
  // 元と先が違う領域でも削除と挿入を同じ履歴にまとめる。
  function move(source,target){
    const editor=getEditor(),{doc,tr}=editor.state
    if(!target||source.doc!==doc||!editor.isEditable||editor.view.composing)return
    const base=source.batch?.base??scopeAt(doc,source.pos),rows=rowsAt(doc,base)
    const start=source.batch?source.batch.start:rows.findIndex(row=>row.pos===source.pos)
    const count=source.batch?.count||1
    if(start<editableStart(rows))return
    const items=rows.slice(start,start+count)
    if(items.some(row=>target.pos>=row.pos&&target.pos<row.pos+row.node.nodeSize))return
    const dest=scopeAt(doc,target.pos)
    const destRows=dest===base?rows:rowsAt(doc,dest)
    const index=target.inside?(target.first?0:destRows.length):destRows.findIndex(row=>row.pos===target.pos)
    if(index<0)return
    let at=Math.max(editableStart(destRows),index+(target.after?1:0))
    if(dest===base&&at>=start&&at<=start+count)return
    try{
      rows.splice(start,count)
      if(dest===base){
        if(at>start)at-=count
        destRows.splice(at,0,...items)
        replaceRows(tr,base,destRows)
      }else{
        replaceRows(tr,base,rows)
        const mapped=tr.mapping.map(dest)
        const next=rowsAt(tr.doc,mapped)
        if(next.length===1&&next[0].node.type.name==='paragraph'&&!next[0].node.content.size){
          next.length=0;at=0
        }
        next.splice(at,0,...items)
        replaceRows(tr,mapped,next)
      }
      if(target.open!=null){
        const pos=tr.mapping.map(target.open)
        const toggle=tr.doc.nodeAt(pos)
        if(toggle?.type.name!=='details')return
        tr.setNodeMarkup(pos,undefined,{...toggle.attrs,open:true})
      }
      tr.doc.check()
      clear()
      editor.view.dispatch(closeHistory(tr))
      editor.view.focus()
    }catch{notify('このブロックはそこに移動できません')}
  }
  function group(pos){
    if(!contains(pos))return null
    const snapshot=selected
    return {
      count:snapshot.end-snapshot.start,rows:picked(),blocks:()=>blocksOf(picked()),color,change,
      replace(blocks){
        if(!active()||selected!==snapshot)return
        const {editor,rows,start,end,base}=snapshot,next=rows.slice(),items=rowsOf(blocks)
        next.splice(start,end-start,...items)
        clear()
        rewrite(editor,next,start,base)
        select(editor,rowsAt(editor.state.doc,base),start,start+items.length,base)
        editor.view.focus()
      },
      canUp:snapshot.start>editableStart(snapshot.rows),canDown:snapshot.end<snapshot.rows.length,
      start:snapshot.start,base:snapshot.base,
      copy,canPaste:!!clipboard,paste:()=>paste(clipboard),
      removeAfterSave(){
        if(!active()||snapshot!==selected)throw Error('移動先には保存しました。選択が変わったため元のブロックは残しました。')
        change('delete')
      }
    }
  }

  // 外部へ渡すのはMarkdownとHTMLだけ。元の構造と画像はこのウィンドウ内で照合する。
  function pack(nodes=blocksOf(picked())){
    const blocks=nodes.map(node=>node.toJSON())
    const {markdown,html,tableText}=clipboardBlocks(blocks)
    const id='potion-blocks-'+crypto.randomUUID(),media={}
    const collect=node=>{
      if(node.type==='image')media[node.attrs.src]=getAssets()[node.attrs.src]
      node.content?.forEach(collect)
    }
    blocks.forEach(collect)
    return {id,blocks,media,markdown:tableText??markdown,table:tableText!=null,html:'<div id="'+id+'">'+html+'</div>'}
  }
  async function copy(cut=false,nodes){
    if(!nodes&&!active())return
    const snapshot=selected,value=pack(nodes)
    try{
      await navigator.clipboard.write([new ClipboardItem({
        'text/plain':new Blob([value.markdown],{type:'text/plain'}),
        'text/html':new Blob([value.html],{type:'text/html'})
      })])
    }catch{throw Error('クリップボードに書き込めません。Ctrl+C または Ctrl+X を使ってください。')}
    clipboard=value
    if(cut&&selected===snapshot)change('delete')
    else notify('ブロックをコピーしました。')
  }
  function paste(value){
    const editor=getEditor()
    if(!value||!editor.isEditable||editor.view.composing)return
    const base=active()?selected.base:scopeAt(editor.state.doc,editor.state.selection.from)
    const rows=rowsAt(editor.state.doc,base)
    const items=rowsOf(value.blocks.map(item=>editor.schema.nodeFromJSON(item)))
    const index=rowAt(rows,editor.state.selection.from)
    const empty=!active()&&rows[index]?.node.type.name==='paragraph'&&!rows[index].node.content.size
    const at=active()?selected.end:Math.max(editableStart(rows),empty?index:index+1)
    rows.splice(at,empty?1:0,...items)
    Object.assign(getAssets(),value.media)
    rewrite(editor,rows,at+items.length-1,base)
    select(editor,rowsAt(editor.state.doc,base),at,at+items.length,base)
    editor.view.focus()
  }
  function inEditor(event){
    const editor=getEditor()
    return editor?.isEditable&&!editor.view.composing&&!event.target.closest('input,textarea,dialog,.popover')&&
      (editor.view.dom.contains(event.target)||event.target===document.body&&active())
  }
  for(const name of ['copy','cut']){
    document.addEventListener(name,event=>{
      if(!active()||!event.clipboardData||!inEditor(event))return
      event.preventDefault();event.stopPropagation()
      const value=pack()
      event.clipboardData.setData('text/plain',value.markdown)
      if(value.table)event.clipboardData.setData('text/html',value.html)
      event.clipboardData.setData(copyType,value.id)
      clipboard=value
      if(name==='cut')change('delete')
    },true)
  }
  document.addEventListener('paste',event=>{
    if(plainPaste()||!clipboard||!event.clipboardData||!inEditor(event))return
    if(event.clipboardData.getData(copyType)!==clipboard.id&&!event.clipboardData.getData('text/html').includes(clipboard.id))return
    event.preventDefault();event.stopPropagation()
    paste(clipboard)
  },true)
  // 同じ選択のまま押した場合だけ、次の範囲へ進む。
  let step
  document.addEventListener('pointerdown',()=>{step=null},true)
  function expand(editor){
    const {selection,doc}=editor.state
    const previous=step?.editor===editor&&step.selection===selection&&step.doc===doc?step.scope:null
    const {$from}=selection
    clear()
    let scope='body'
    if(previous&&previous!=='group'){
      editor.commands.selectAll()
      scope='page'
    }else if(!previous&&$from.parent.type.name==='pageTitle'){
      editor.commands.setTextSelection({from:1,to:doc.firstChild.nodeSize-1})
      scope='title'
    }else{
      let base=0
      if(!previous){
        for(let d=$from.depth;d>0;d--){
          const node=$from.node(d)
          if(['detailsContent','blockquote','callout','column'].includes(node.type.name)){
            base=$from.start(d);break
          }
          if(node.type.name==='details'){
            base=$from.start(d)+node.firstChild.nodeSize+1;break
          }
        }
      }
      if(base)scope='group'
      const rows=rowsAt(doc,base),start=base?0:1
      // 書式変更や入力にも選択を渡し、非テキストの端はブロック選択で補う。
      const from=rows[start].pos,to=rows.at(-1).pos+rows.at(-1).node.nodeSize
      const range=TextSelection.between(doc.resolve(from),doc.resolve(to))
      if(range.from>=from&&range.to<=to)editor.view.dispatch(editor.state.tr.setSelection(range))
      else if(!selection.empty)editor.commands.setTextSelection(selection.from)
      select(editor,rows,start,rows.length,base)
    }
    step={editor,selection:editor.state.selection,doc,scope}
  }
  function key(event){
    if(!['Control','Meta','a','A'].includes(event.key))step=null
    if((event.ctrlKey||event.metaKey)&&!event.altKey&&!event.shiftKey&&event.key.toLowerCase()==='a'&&inEditor(event)){
      event.preventDefault();event.stopPropagation()
      if(!event.repeat)expand(getEditor())
      return true
    }
    if(!active()||!inEditor(event)||event.isComposing)return false
    const k=event.key.toLowerCase()
    let action
    if(k==='escape'){
      const editor=getEditor()
      reset()
      if(!editor.state.selection.empty)editor.commands.setTextSelection(editor.state.selection.from)
    }
    else if(k==='delete'||k==='backspace')action='delete'
    else if((event.ctrlKey||event.metaKey)&&k==='d')action='duplicate'
    else if(event.altKey&&k==='arrowup')action='up'
    else if(event.altKey&&k==='arrowdown')action='down'
    else{
      if(!event.ctrlKey&&!event.metaKey&&!event.altKey&&!event.shiftKey&&k!=='control'&&k!=='meta')clear()
      return false
    }
    event.preventDefault();event.stopPropagation()
    if(action)change(action)
    return true
  }
  return {active,group,reset,key,move,contains,copyOne:node=>copy(false,[node]),selecting:()=>!!drag?.started}
}
