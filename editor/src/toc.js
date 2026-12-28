import {v0 as Node,Plugin} from './vendor.js'

export function outline(editor){
  const result=[]
  editor.state.doc.descendants((node,pos)=>{if(node.type.name==='heading'||(node.type.name==='detailsSummary'&&node.attrs.level))result.push({pos,level:node.attrs.level,text:node.textContent||'無題の見出し',id:`potion-heading-${result.length+1}`})})
  return result
}
let highlight
export function jump(editor,item){
  const heading=editor.view.nodeDOM(item.pos)
  if(!heading?.matches('h1,h2,h3,h4,h5,h6,summary[data-level]'))return
  for(let parent=heading.parentElement;parent;parent=parent.parentElement){
    if(parent.matches('[data-type=details]:not(.is-open)'))parent.querySelector(':scope > button')?.click()
  }
  editor.commands.setTextSelection(item.pos+1)
  const target=editor.view.nodeDOM(item.pos)
  const reduced=document.body.classList.contains('no-motion')||matchMedia('(prefers-reduced-motion: reduce)').matches
  target.scrollIntoView({block:'start',behavior:reduced?'instant':'smooth'})
  // 編集中の見出しの属性を直接変更するとProseMirrorの再描画で消えてしまう。
  highlight?.cancel()
  const cue={backgroundColor:'var(--block-tint)',borderRadius:'5px'}
  highlight=target.animate(reduced?[cue,cue]:[cue,{...cue,offset:.72},{backgroundColor:'transparent',borderRadius:'5px'}],2200)
  highlight.onfinish=event=>{if(event.target===highlight)highlight=null}
}
function links(editor,items){
  const list=document.createElement('ul')
  for(const item of items){const row=document.createElement('li'),link=document.createElement('a');link.href='#'+item.id;link.textContent=item.text;link.title=item.text;link.style.setProperty('--level',item.level);link.onclick=event=>{event.preventDefault();jump(editor,item)};row.append(link);list.append(row)}
  if(!items.length){const row=document.createElement('li');row.textContent='見出しを追加すると目次が表示されます';list.append(row)}
  return list
}
// スクロール中はリンクを作り直さず、現在の節だけを更新する。
let currentOutline, frame
function scheduleOutline(){
  if(frame)return
  frame=requestAnimationFrame(()=>{
    frame=0
    if(!currentOutline)return
    const {editor,items,bar,scroll}=currentOutline
    if(bar.hidden||editor.isDestroyed||!editor.view.dom.isConnected)return
    const line=scroll.getBoundingClientRect().top+Math.min(140,scroll.clientHeight*.24)
    const end=scroll.scrollTop>0&&scroll.scrollTop+scroll.clientHeight>=scroll.scrollHeight-2
    let index=-1
    for(let i=0;i<items.length;i++){
      const heading=editor.view.nodeDOM(items[i].pos)
      if(!heading?.getClientRects().length)continue
      const past=heading.getBoundingClientRect().top<=line
      if(index<0||end||past)index=i
      if(!end&&!past)break
    }
    const link=bar.firstChild.children[index]?.firstChild
    const old=bar.querySelector('[aria-current]')
    if(old!==link){
      old?.removeAttribute('aria-current')
      link?.setAttribute('aria-current','location')
    }
    if(!link||bar.matches(':hover,:focus-within'))return
    if(link.offsetTop<bar.scrollTop||link.offsetTop+link.offsetHeight>bar.scrollTop+bar.clientHeight)
      bar.scrollTop=link.offsetTop-bar.clientHeight/2
  })
}
export function refreshOutline(editor){
  if(!editor||editor.isDestroyed||!editor.view.dom.isConnected)return
  const items=outline(editor)
  for(const block of editor.view.dom.querySelectorAll('.toc-block'))block.replaceChildren(links(editor,items))
  let bar=document.getElementById('outline-bar')
  if(!bar){bar=document.createElement('nav');bar.id='outline-bar';bar.setAttribute('aria-label','ページの目次');document.getElementById('main-pane').append(bar)}
  const scroll=document.getElementById('scroll')
  if(!currentOutline){
    scroll.addEventListener('scroll',scheduleOutline,{passive:true})
    bar.addEventListener('mouseleave',scheduleOutline)
    bar.addEventListener('focusout',scheduleOutline)
    const observer=new ResizeObserver(scheduleOutline)
    observer.observe(scroll);observer.observe(document.getElementById('editor'))
  }
  currentOutline={editor,items,bar,scroll}
  bar.hidden=items.length<2;bar.replaceChildren(links(editor,items))
  scheduleOutline()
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
