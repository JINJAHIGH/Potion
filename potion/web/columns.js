import {v0 as Node} from './vendor.js'
export const Column=Node.create({name:'column',content:'block+',isolating:true,defining:true,parseHTML:()=>[{tag:'div[data-potion-column]'}],renderHTML:()=>['div',{'data-potion-column':'',class:'potion-column'},0]})
export const Columns=Node.create({
 name:'columns',group:'block',content:'column{2,4}',isolating:true,defining:true,
 parseHTML:()=>[{tag:'div[data-potion-columns]'}],renderHTML:()=>['div',{'data-potion-columns':'',class:'potion-columns'},0],
 addNodeView(){return ({node,getPos,editor})=>{
  let current=node;const dom=document.createElement('section');dom.className='columns-block'
  const tools=document.createElement('div');tools.className='columns-tools';tools.contentEditable='false'
  const contentDOM=document.createElement('div');contentDOM.className='potion-columns'
  const flatten=document.createElement('button');flatten.textContent='列を解除';flatten.onclick=()=>{const blocks=[];current.forEach(column=>column.forEach(block=>blocks.push(block.toJSON())));const pos=getPos();editor.chain().focus().insertContentAt({from:pos,to:pos+current.nodeSize},blocks).run()}
  tools.append(flatten);dom.append(tools,contentDOM)
  return {dom,contentDOM,update(next){if(next.type!==current.type)return false;current=next;return true},stopEvent:event=>tools.contains(event.target),ignoreMutation:mutation=>mutation.type!=='selection'&&tools.contains(mutation.target)}
 }}
})
export function insertColumns(editor,count){
 const {$from}=editor.state.selection
 if($from.parent.type.name==='pageTitle')return false
 const depth=Array.from({length:$from.depth},(_,index)=>index+1).find(index=>$from.node(index).type.name==='column')
 if(depth)return false
 const pos=$from.before(1),node=editor.state.doc.nodeAt(pos)
 const content=Array.from({length:count},(_,index)=>({type:'column',content:index===0?[node.toJSON()]:[{type:'paragraph'}]}))
 return editor.chain().focus().insertContentAt({from:pos,to:pos+node.nodeSize},{type:'columns',content}).run()
}
