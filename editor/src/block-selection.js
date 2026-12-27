import {v17 as closeHistory,v16 as TextSelection} from './vendor.js'
import {clipboardBlocks} from './clipboard.js'

const isList=node=>['bulletList','orderedList','taskList'].includes(node.type.name)

// 本文直下のリストだけ項目ごとに扱う。入れ子や表はその中身と一緒に運ぶ。
function rowsOf(nodes){
  const rows=[]
  let pos=0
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
  return rows[1]?.node.type.name==='tableOfContents'?2:1
}
function rowAt(rows,pos){
  return rows.findLastIndex(row=>row.pos<=pos)
}
// 変更のない前後はそのままにし、1回の「元に戻す」で全体を戻せるようにする。
function rewrite(editor,rows,cursor){
  const {doc,tr,schema}=editor.state
  const blocks=blocksOf(rows)
  if(blocks.length===1)blocks.push(schema.nodes.paragraph.create())
  let start=0,end=doc.childCount,last=blocks.length,from=0,to=doc.content.size
  while(start<end&&doc.child(start)===blocks[start])from+=blocks[start++].nodeSize
  while(end>start&&last>start&&doc.child(end-1)===blocks[last-1]){
    to-=blocks[--last].nodeSize;end--
  }
  tr.replaceWith(from,to,blocks.slice(start,last))
  tr.doc.check()
  const updated=rowsOf(tr.doc.content.content)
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
    const {editor,rows,start,end}=selected
    const rect=scroll.getBoundingClientRect(),body=editor.view.dom.getBoundingClientRect()
    const fragment=document.createDocumentFragment()
    for(const row of rows.slice(start,end)){
      const dom=editor.view.nodeDOM(row.pos)
      if(!dom)continue
      const r=dom.getBoundingClientRect()
      const tint=document.createElement('div')
      tint.className='block-target'
      Object.assign(tint.style,{top:r.top-rect.top+scroll.scrollTop+1+'px',height:Math.max(2,r.height-2)+'px',
        left:body.left-rect.left-5+'px',width:body.width+10+'px'})
      fragment.append(tint)
    }
    layer.replaceChildren(fragment)
  }
  const observer=new ResizeObserver(render)
  observer.observe(document.getElementById('editor'))
  window.addEventListener('resize',render)
  function select(editor,rows,start,end){
    selected={editor,doc:editor.state.doc,rows,start,end}
    document.body.classList.add('has-blocks')
    render()
  }
  function contains(pos){
    if(!active())return false
    const {rows,start,end}=selected
    const index=rowAt(rows,pos)
    return index>=start&&index<end
  }
  function measure(){
    const editor=getEditor(),rows=rowsOf(editor.state.doc.content.content)
    const top=scroll.getBoundingClientRect().top-scroll.scrollTop
    const bounds=rows.map(row=>{
      const r=editor.view.nodeDOM(row.pos).getBoundingClientRect()
      return {top:r.top-top,bottom:r.bottom-top}
    })
    return {editor,rows,bounds}
  }
  function sweep(){
    frame=0
    if(!drag?.started)return
    const {editor,rows,bounds,x,y,origin,left}=drag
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
    const start=bounds.findIndex((item,i)=>i>=editableStart(rows)&&item.bottom>=a)
    const end=bounds.findLastIndex(item=>item.top<=b)+1
    if(start<0||end<=start){clear();return}
    if(start!==selected?.start||end!==selected?.end)select(editor,rows,start,end)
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
    if(!editor?.isEditable||editor.view.composing||event.target.closest('button,input,textarea,a,select,dialog,.columns-block,.tableWrapper,.code-block,.image-block'))return
    const r=editor.view.dom.getBoundingClientRect(),pane=scroll.getBoundingClientRect()
    const x=event.clientX,y=event.clientY
    if(x>=pane.left+scroll.clientWidth||y<r.top||y>r.bottom+40)return
    // 行末の余白からも開始できる。文字の上から始めた場合は通常の文字選択に任せる。
    let caret
    if(x>=r.left&&x<=r.right&&event.target!==editor.view.dom){
      const line=event.target.closest('p,h1,h2,h3,h4,h5,h6')
      if(!line||line.classList.contains('page-title')||!line.textContent)return
      const range=document.createRange()
      range.selectNodeContents(line)
      const textRects=[...range.getClientRects()].filter(rect=>rect.top<=y&&rect.bottom>=y)
      if(!textRects.length||textRects.some(rect=>x<rect.right+10))return
      caret=editor.view.posAtCoords({left:x,top:y})?.pos
    }
    closeMenu()
    event.preventDefault()
    drag={left:x,origin:y-pane.top+scroll.scrollTop,initial:y,id:event.pointerId,caret}
    scroll.setPointerCapture(event.pointerId)
  },true)
  scroll.addEventListener('pointermove',event=>{
    if(!drag||event.pointerId!==drag.id)return
    if(!drag.started){
      if(Math.hypot(event.clientX-drag.left,event.clientY-drag.initial)<5)return
      Object.assign(drag,measure(),{started:true})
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
        showHandle(editor.view.nodeDOM(rows[end-1].pos),event.clientX,event.clientY)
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
  function change(action,target){
    if(!active())return
    const {editor,rows,start,end}=selected
    const next=rows.slice(),items=picked()
    let at=start
    if(action!=='duplicate')next.splice(start,items.length)
    if(action==='duplicate')at=end
    if(action==='up')at--
    if(action==='down')at++
    if(action==='drop'){
      if(target>=start&&target<=end)return
      at=target>end?target-items.length:target
    }
    if(at<editableStart(rows)||at>next.length)return
    if(action!=='delete')next.splice(at,0,...items)
    clear()
    rewrite(editor,next,at)
    if(action!=='delete')select(editor,rowsOf(editor.state.doc.content.content),at,at+items.length)
    editor.view.focus()
  }
  function color(mark,hex){
    if(!active())return
    const {editor,rows,start,end}=selected
    const from=rows[start].pos,last=rows[end-1],to=last.pos+last.node.nodeSize
    const type=editor.schema.marks[mark]
    const tr=editor.state.tr.removeMark(from,to,type)
    if(hex)tr.addMark(from,to,type.create({color:hex}))
    editor.view.dispatch(closeHistory(tr))
    select(editor,rowsOf(editor.state.doc.content.content),start,end)
    editor.view.focus()
  }
  function destination(rows,pos,after){
    const index=rowAt(rows,pos)
    return Math.max(editableStart(rows),index+(after?1:0))
  }
  function group(pos){
    if(!contains(pos))return null
    const snapshot=selected
    return {
      count:snapshot.end-snapshot.start,rows:picked(),blocks:()=>blocksOf(picked()),color,change,
      replace(blocks){
        if(!active()||selected!==snapshot)return
        const {editor,rows,start,end}=snapshot,next=rows.slice(),items=rowsOf(blocks)
        next.splice(start,end-start,...items)
        clear()
        rewrite(editor,next,start)
        select(editor,rowsOf(editor.state.doc.content.content),start,start+items.length)
        editor.view.focus()
      },
      canUp:snapshot.start>editableStart(snapshot.rows),canDown:snapshot.end<snapshot.rows.length,
      destination:(pos,after)=>destination(snapshot.rows,pos,after),
      drop(target){
        if(snapshot.editor!==getEditor()||snapshot.doc!==getEditor().state.doc||!getEditor().isEditable)return
        selected=snapshot
        change('drop',target)
      },
      copy,canPaste:!!clipboard,paste:()=>paste(clipboard),
      removeAfterSave(){
        if(!active()||snapshot!==selected)throw Error('移動先には保存しました。選択が変わったため元のブロックは残しました。')
        change('delete')
      }
    }
  }

  // 外部へ渡すのはMarkdownとHTMLだけ。元の構造と画像はこのウィンドウ内で照合する。
  function pack(){
    const blocks=blocksOf(picked()).map(node=>node.toJSON())
    const {markdown,html}=clipboardBlocks(blocks)
    const id='potion-blocks-'+crypto.randomUUID(),media={}
    const collect=node=>{
      if(node.type==='image')media[node.attrs.src]=getAssets()[node.attrs.src]
      node.content?.forEach(collect)
    }
    blocks.forEach(collect)
    return {id,blocks,media,markdown,html:'<div id="'+id+'">'+html+'</div>'}
  }
  async function copy(cut=false){
    if(!active())return
    const snapshot=selected,value=pack()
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
    const rows=rowsOf(editor.state.doc.content.content)
    const items=rowsOf(value.blocks.map(item=>editor.schema.nodeFromJSON(item)))
    const index=rowAt(rows,editor.state.selection.from)
    const empty=!active()&&rows[index]?.node.type.name==='paragraph'&&!rows[index].node.content.size
    const at=active()?selected.end:Math.max(editableStart(rows),empty?index:index+1)
    rows.splice(at,empty?1:0,...items)
    Object.assign(getAssets(),value.media)
    rewrite(editor,rows,at+items.length-1)
    select(editor,rowsOf(editor.state.doc.content.content),at,at+items.length)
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
      event.clipboardData.setData('text/html',value.html)
      clipboard=value
      if(name==='cut')change('delete')
    },true)
  }
  document.addEventListener('paste',event=>{
    if(!clipboard||!event.clipboardData||!inEditor(event))return
    if(!event.clipboardData.getData('text/html').includes(clipboard.id))return
    event.preventDefault();event.stopPropagation()
    paste(clipboard)
  },true)
  function key(event){
    if(!active()||!inEditor(event)||event.isComposing)return false
    const k=event.key.toLowerCase()
    let action
    if(k==='escape')reset()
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
  return {active,group,reset,key,contains,selecting:()=>!!drag?.started}
}
