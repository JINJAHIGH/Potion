import {icon} from './icons.js'
const groups=[['recent','最近使った絵文字','clock'],[0,'顔と気持ち','smile'],[1,'人と体','person'],[3,'動物と自然','paw'],[4,'食べ物と飲み物','food'],[5,'旅行と場所','plane'],[6,'活動','ball'],[7,'物','bulb'],[8,'記号','symbols'],[9,'旗','flag']]
const cache=new Map(),size=120
let dispose=()=>{}
export function closeEmojiPicker(){dispose()}
export function showEmojiPicker(anchor,recent,onSelect){
  dispose();let group=recent.length?'recent':0,page=0,items=[],request=0,alive=true
  const el=(tag,cls,text)=>{const node=document.createElement(tag);node.className=cls||'';if(text!==undefined)node.textContent=text;return node}
  const panel=el('section','popover');panel.id='emoji-picker';panel.setAttribute('role','dialog');panel.setAttribute('aria-label','ページの絵文字')
  const top=el('div','emoji-top'),heading=el('strong','','絵文字'),remove=el('button','','削除')
  remove.onclick=()=>choose('');top.append(heading,remove)
  const search=el('input');search.type='search';search.placeholder='このカテゴリを検索';search.setAttribute('aria-label','絵文字を検索')
  const content=el('div','emoji-content'),pagination=el('div','emoji-pagination'),categories=el('nav','emoji-categories');categories.setAttribute('aria-label','絵文字の分類')
  panel.append(top,search,content,pagination,categories);document.body.append(panel)
  function choose(value){onSelect(value);dispose()}
  function render(){
    const query=search.value.trim().toLocaleLowerCase(),filtered=items.filter(item=>[item.emoji,item.annotation,...(item.tags||[])].join(' ').toLocaleLowerCase().includes(query))
    const pages=Math.max(1,Math.ceil(filtered.length/size));page=Math.min(page,pages-1)
    content.replaceChildren();const section=el('section');section.id='emoji-group-'+group
    section.append(el('h3','',groups.find(row=>row[0]===group)[1]));const grid=el('div','emoji-grid')
    for(const item of filtered.slice(page*size,(page+1)*size)){const button=el('button','',item.emoji);button.title=item.annotation;button.setAttribute('aria-label',item.annotation);button.onclick=()=>choose(item.emoji);grid.append(button)}
    section.append(grid);if(!filtered.length)section.append(el('p','','絵文字が見つかりません'));content.append(section);content.scrollTop=0
    const previous=el('button'),next=el('button');previous.append(icon('back'));next.append(icon('next'));previous.setAttribute('aria-label','前のページ');next.setAttribute('aria-label','次のページ');previous.disabled=page===0;next.disabled=page===pages-1
    previous.onclick=()=>{page--;render()};next.onclick=()=>{page++;render()};pagination.replaceChildren(previous,el('span','',`${page+1} / ${pages} · ${filtered.length}件`),next)
    for(const button of categories.children)button.setAttribute('aria-pressed',String(button.dataset.group===String(group)))
  }
  async function load(id){
    group=id;page=0;search.value='';const generation=++request;content.replaceChildren(el('p','','読み込み中…'));pagination.replaceChildren()
    try{let data;if(id==='recent')data=recent.map(emoji=>({emoji,annotation:emoji}));else {if(!cache.has(id))cache.set(id,fetch(`emoji-${id}.json`).then(response=>{if(!response.ok)throw Error();return response.json()}).catch(error=>{cache.delete(id);throw error}));data=await cache.get(id)}
      if(!alive||request!==generation)return;items=data;render()
    }catch{if(alive&&request===generation)content.replaceChildren(el('p','','絵文字を読み込めません。カテゴリを選び直してください。'))}
  }
  for(const [id,label,name] of groups){const button=el('button');button.append(icon(name));button.dataset.group=id;button.title=label;button.setAttribute('aria-label',label);button.onclick=()=>load(id);categories.append(button)}
  search.oninput=()=>{page=0;render()};load(group)
  const rect=anchor.getBoundingClientRect();panel.style.left=Math.max(8,Math.min(rect.left,innerWidth-390))+'px';panel.style.top=Math.max(8,Math.min(rect.bottom+6,innerHeight-500))+'px'
  function outside(event){if(!panel.contains(event.target)&&!anchor.contains(event.target))dispose()}
  panel.onkeydown=event=>{if(event.isComposing)return;if(event.key==='Escape'){event.preventDefault();event.stopPropagation();dispose();anchor.focus()}
    if(event.target.closest('.emoji-grid')&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)){event.preventDefault();const buttons=[...content.querySelectorAll('button')],index=buttons.indexOf(event.target),delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:-10,ArrowDown:10}[event.key];buttons[Math.max(0,Math.min(buttons.length-1,index+delta))]?.focus()}}
  document.addEventListener('pointerdown',outside);dispose=()=>{alive=false;document.removeEventListener('pointerdown',outside);panel.remove();dispose=()=>{}};search.focus()
}
