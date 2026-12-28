import {v0 as Node,v17 as closeHistory} from './vendor.js'
export const Column=Node.create({
 name:'column',content:'block+',isolating:true,defining:true,
 addAttributes:()=>({weight:{default:1000,rendered:false}}),
 parseHTML:()=>[{tag:'div[data-potion-column]'}],
 renderHTML:({node})=>['div',{'data-potion-column':'',class:'potion-column',style:'flex-grow:'+node.attrs.weight},0]
})

// 境界の両側だけを調整する。確定までは補助線だけを動かし、履歴は1回にまとめる。
function divider(tools,body,index,editor,getPos){
 const grip=document.createElement('button')
 grip.type='button';grip.className='column-divider'
 grip.title=(index+1)+'列目の幅を調整'
 grip.setAttribute('aria-label',grip.title)
 let start
 function measure(){
  const left=body.children[index].getBoundingClientRect(),right=body.children[index+1].getBoundingClientRect()
  return {left:left.width,right:right.width,x:(left.right+right.left)/2,doc:editor.state.doc}
 }
 function limit(pair,dx){
  const min=Math.min(72,(pair.left+pair.right)*.2)
  return Math.max(min-pair.left,Math.min(pair.right-min,dx))
 }
 function resize(pair,dx){
  const pos=getPos()
  if(!editor.isEditable||editor.view.composing||pos==null||editor.state.doc!==pair.doc)return
  const node=pair.doc.nodeAt(pos)
  let at=pos+1
  for(let i=0;i<index;i++)at+=node.child(i).nodeSize
  const a=node.child(index),b=node.child(index+1),total=a.attrs.weight+b.attrs.weight
  const weight=Math.round(total*(pair.left+limit(pair,dx))/(pair.left+pair.right))
  if(weight===a.attrs.weight||weight<1||total-weight<1||Math.max(weight,total-weight)>100000)return
  const tr=editor.state.tr.setNodeMarkup(at,undefined,{...a.attrs,weight})
  tr.setNodeMarkup(at+a.nodeSize,undefined,{...b.attrs,weight:total-weight})
  editor.view.dispatch(closeHistory(tr))
 }
 grip.onpointerdown=e=>{
  if(e.button!==0||!editor.isEditable)return
  e.preventDefault();start=measure();start.pointer=e.clientX
  grip.setPointerCapture(e.pointerId)
 }
 grip.onpointermove=e=>{
  if(start)grip.style.transform='translateX('+limit(start,e.clientX-start.pointer)+'px)'
 }
 grip.onlostpointercapture=()=>{start=null;grip.style.transform=''}
 grip.onpointerup=e=>{if(start)resize(start,e.clientX-start.pointer)}
 grip.onkeydown=e=>{
  if(!['ArrowLeft','ArrowRight'].includes(e.key))return
  e.preventDefault();e.stopPropagation();resize(measure(),e.key==='ArrowLeft'?-12:12)
 }
 tools.append(grip)
 return ()=>{
  if(body.children[index+1])grip.style.left=(measure().x-body.getBoundingClientRect().left-6)+'px'
 }
}
export const Columns=Node.create({
 name:'columns',group:'block',content:'column{2,4}',isolating:true,defining:true,
 parseHTML:()=>[{tag:'div[data-potion-columns]'}],renderHTML:()=>['div',{'data-potion-columns':'',class:'potion-columns'},0],
 addNodeView(){return ({node,getPos,editor})=>{
  let current=node;const dom=document.createElement('section');dom.className='columns-block'
  const tools=document.createElement('div');tools.className='columns-tools';tools.contentEditable='false'
  const contentDOM=document.createElement('div');contentDOM.className='potion-columns'
  const flatten=document.createElement('button');flatten.textContent='列を解除';flatten.onclick=()=>{const blocks=[];current.forEach(column=>column.forEach(block=>blocks.push(block.toJSON())));const pos=getPos();editor.chain().focus().insertContentAt({from:pos,to:pos+current.nodeSize},blocks).run()}
  tools.append(flatten);dom.append(tools,contentDOM)
  let guides=[]
  const observer=new ResizeObserver(()=>guides.forEach(position=>position()))
  function rebuild(){
    observer.disconnect()
    tools.querySelectorAll('.column-divider').forEach(item=>item.remove())
    guides=Array.from({length:current.childCount-1},(_,i)=>divider(tools,contentDOM,i,editor,getPos))
    queueMicrotask(()=>{
      if(!dom.isConnected)return
      for(const col of contentDOM.children)observer.observe(col)
      guides.forEach(position=>position())
    })
  }
  rebuild()
  return {dom,contentDOM,update(next){
    if(next.type!==current.type||next.childCount!==current.childCount)return false
    current=next;queueMicrotask(()=>{if(dom.isConnected)guides.forEach(position=>position())})
    return true
  },destroy:()=>observer.disconnect(),stopEvent:event=>tools.contains(event.target),ignoreMutation:mutation=>mutation.type!=='selection'&&tools.contains(mutation.target)}
 }}
})
export function insertColumns(editor,count){
 const {$from}=editor.state.selection
 if($from.parent.type.name==='pageTitle')return false
 let depth=$from.depth
 while(depth>0&&!['column','detailsContent','callout'].includes($from.node(depth).type.name))depth--
 const pos=$from.before(depth+1),node=editor.state.doc.nodeAt(pos)
 if(!node||node.type.name==='tableOfContents')return false
 const content=Array.from({length:count},(_,index)=>({type:'column',content:index===0?[node.toJSON()]:[{type:'paragraph'}]}))
 return editor.chain().focus().insertContentAt({from:pos,to:pos+node.nodeSize},{type:'columns',content}).run()
}
