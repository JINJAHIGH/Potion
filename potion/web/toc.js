import {v0 as Node,Plugin} from './vendor.js'

export function outline(editor){
  const result=[]
  editor.state.doc.descendants((node,pos)=>{if(node.type.name==='heading')result.push({pos,level:node.attrs.level,text:node.textContent||'無題の見出し',id:`potion-heading-${result.length+1}`})})
  return result
}
function jump(editor,item){
  const target=editor.view.nodeDOM(item.pos)
  for(let parent=target?.parentElement;parent;parent=parent.parentElement)if(parent.tagName==='DETAILS')parent.open=true
  editor.commands.setTextSelection(item.pos+1)
  target?.classList.remove('toc-target');requestAnimationFrame(()=>target?.classList.add('toc-target'));setTimeout(()=>target?.classList.remove('toc-target'),1800)
  target?.scrollIntoView({block:'start',behavior:document.body.classList.contains('no-motion')||matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
}
function links(editor,items,mini=false){
  const list=document.createElement('ul')
  for(const item of items){const row=document.createElement('li'),link=document.createElement('a');link.href='#'+item.id;link.textContent=item.text;link.title=item.text;link.style.setProperty('--level',item.level);link.onclick=event=>{event.preventDefault();jump(editor,item)};row.append(link);list.append(row)}
  if(!items.length){const row=document.createElement('li');row.textContent='見出しを追加すると目次が表示されます';list.append(row)}
  return list
}
export function refreshOutline(editor){
  if(!editor||editor.isDestroyed||!editor.view.dom.isConnected)return
  const items=outline(editor)
  for(const item of items){const element=editor.view.nodeDOM(item.pos);if(element)element.id=item.id}
  for(const block of editor.view.dom.querySelectorAll('.toc-block'))block.replaceChildren(links(editor,items))
  let bar=document.getElementById('outline-bar')
  if(!bar){bar=document.createElement('nav');bar.id='outline-bar';bar.setAttribute('aria-label','ページの目次');document.getElementById('main-pane').append(bar)}
  bar.hidden=items.length<2;bar.replaceChildren(links(editor,items,true))
}
export const TableOfContents=Node.create({
  name:'tableOfContents',group:'block',atom:true,draggable:false,
  addProseMirrorPlugins(){return [new Plugin({appendTransaction(transactions,oldState,state){
    if(!transactions.some(tr=>tr.docChanged))return null
    const found=[];state.doc.descendants((node,pos)=>{if(node.type.name==='tableOfContents')found.push({node,pos})})
    if(!found.length||found.length===1&&found[0].pos===state.doc.firstChild.nodeSize)return null
    const tr=state.tr;for(const item of found.slice().reverse())tr.delete(item.pos,item.pos+item.node.nodeSize)
    tr.insert(tr.doc.firstChild.nodeSize,found[0].node);return tr
  }})]},
  parseHTML:()=>[{tag:'nav[data-potion-toc]'}],renderHTML:()=>['nav',{'data-potion-toc':''}],
  addNodeView(){return ({editor})=>{
    const dom=document.createElement('nav');dom.className='toc-block';dom.contentEditable='false';dom.setAttribute('aria-label','目次')
    dom.replaceChildren(links(editor,outline(editor)))
    return {dom,stopEvent:()=>true,ignoreMutation:()=>true}
  }},
})
