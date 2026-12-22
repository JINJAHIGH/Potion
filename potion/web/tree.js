import {icon} from './icons.js'
export function createTree({api,pages,current,title,openPage,createPage,deletePage,preferences,savePreferences,report}){
  const nav=document.getElementById('pages'),sidebar=document.getElementById('sidebar'),menu=document.getElementById('sidebar-menu')
  let state={nodes:[],revision:null},parent=null,dragged=null,contextNode=null
  const collapsed=new Set(preferences.collapsedFolders||[])
  async function refresh(){state=await api('tree');render()}
  async function update(action){try{state=await api('tree',{revision:state.revision,action});render();return state}catch(error){await refresh().catch(()=>{});throw error}}
  const children=id=>[...state.nodes,...pages().filter(p=>!state.nodes.some(n=>n.id===p.id)).map(p=>({id:p.id,kind:'page',parent:p.parent??null}))].filter(node=>node.parent===id)
  function toggle(id){collapsed.has(id)?collapsed.delete(id):collapsed.add(id);savePreferences({collapsedFolders:[...collapsed]});render()}
  async function folder(){const name=prompt('フォルダ名','新しいフォルダ');if(!name?.trim())return;const result=await update({operation:'folder',name:name.trim(),parent});parent=result.id;collapsed.delete(parent);render()}
  async function move(id,targetParent,index,reveal=true){await update({operation:'move',id,parent:targetParent,index});if(targetParent&&reveal){collapsed.delete(targetParent);savePreferences({collapsedFolders:[...collapsed]});render()}}
  function render(){
    window.Note.refreshOutline?.();nav.replaceChildren();const query=document.getElementById('search').value.trim().toLocaleLowerCase(),pageMap=new Map(pages().map(page=>[page.id,page]))
    const matches=node=>node.kind==='folder'?(node.name.toLocaleLowerCase().includes(query)||children(node.id).some(matches)):title(node.id).toLocaleLowerCase().includes(query)
    function branch(id,depth){for(const node of children(id)){
      if(query&&!matches(node))continue
      if(node.kind==='page'&&!pageMap.has(node.id))continue
      const row=document.createElement('div');row.className='tree-row';row.dataset.id=node.id;row.dataset.kind=node.kind;row.style.setProperty('--depth',depth);row.draggable=true;row.setAttribute('role','treeitem')
      const button=document.createElement('button');button.className=node.kind==='page'?'page-row':'folder-row';button.dataset.id=node.id;button.title=node.kind==='folder'?node.name:title(node.id)
      const label=document.createElement('span');label.className='tree-label';label.textContent=button.title
      if(node.kind==='folder'){
        const expanded=!collapsed.has(node.id);button.append(icon(expanded?'down':'right'),icon(expanded?'folderOpen':'folder'),label);button.querySelectorAll('svg')[1].style.color=node.color||'';row.setAttribute('aria-expanded',String(expanded));button.onclick=()=>{parent=node.id;toggle(node.id)}
      }else{button.append((window.Note.tabInfo(node.id).icon||pageMap.get(node.id)?.icon)?document.createTextNode((window.Note.tabInfo(node.id).icon||pageMap.get(node.id).icon)+' '):icon('file'),label);button.setAttribute('aria-current',String(current()===node.id));button.onclick=()=>{parent=node.parent;openPage(node.id)}}
      row.append(button);row.ondragstart=event=>{dragged=node.id;event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('application/x-potion-tree',node.id);row.classList.add('tree-dragging')}
      row.ondragend=()=>{dragged=null;for(const item of nav.querySelectorAll('[data-drop]'))delete item.dataset.drop;row.classList.remove('tree-dragging')}
      row.ondragover=event=>{if(!dragged)return;event.preventDefault();event.stopPropagation();const rect=row.getBoundingClientRect(),ratio=(event.clientY-rect.top)/rect.height;row.dataset.drop=node.kind==='folder'&&ratio>.25&&ratio<.75?'inside':ratio<.5?'before':'after';event.dataTransfer.dropEffect='move'}
      row.ondragleave=()=>delete row.dataset.drop
      row.ondrop=event=>{if(!dragged)return;event.preventDefault();event.stopPropagation();const id=dragged,placement=row.dataset.drop;delete row.dataset.drop;dragged=null;if(id===node.id)return
        const targetParent=placement==='inside'?node.id:node.parent,siblings=children(targetParent).filter(item=>item.id!==id),index=placement==='inside'?siblings.length:siblings.findIndex(item=>item.id===node.id)+(placement==='after'?1:0)
        move(id,targetParent,index).catch(report)
      }
      row.onkeydown=event=>{if(event.altKey&&['ArrowUp','ArrowDown','ArrowLeft'].includes(event.key)){event.preventDefault();const siblings=children(node.parent).filter(item=>item.id!==node.id),position=children(node.parent).findIndex(item=>item.id===node.id)
        if(event.key==='ArrowLeft'){const outer=state.nodes.find(item=>item.id===node.parent)?.parent??null;move(node.id,outer,children(outer).filter(item=>item.id!==node.id).length).catch(report)}else move(node.id,node.parent,Math.max(0,Math.min(siblings.length,position+(event.key==='ArrowUp'?-1:1)))).catch(report)
      }}
      nav.append(row);if(node.kind==='folder'&&!collapsed.has(node.id))branch(node.id,depth+1)
    }}branch(null,0)
    if(!nav.childElementCount){const empty=document.createElement('p');empty.className='empty-list';empty.textContent='ページが見つかりません';nav.append(empty)}
  }
  nav.setAttribute('role','tree');nav.setAttribute('aria-label','フォルダとページ')
  nav.ondragover=event=>{if(dragged&&event.target===nav)event.preventDefault()}
  nav.ondrop=event=>{if(dragged&&event.target===nav){event.preventDefault();const id=dragged;dragged=null;move(id,null,children(null).filter(item=>item.id!==id).length).catch(report)}}
  const make=(name,label,run)=>{const button=document.createElement('button');button.append(icon(name),document.createTextNode(label));button.onclick=()=>{menu.hidden=true;Promise.resolve().then(run).catch(report)};menu.prepend(button);return button}
  const rename=make('edit','フォルダ名を変更',()=>{const name=prompt('フォルダ名',contextNode?.name||'');if(name?.trim())return update({operation:'rename',id:contextNode.id,name:name.trim()})})
  const color=make('font','フォルダの色を変更',()=>{const value=prompt('色（例: #7952dc、空欄で既定色）',contextNode?.color||'');if(value!==null)return update({operation:'color',id:contextNode.id,color:value})})
  const remove=make('trash','ファイルを削除',()=>deletePage(contextNode))
  make('file','ファイル作成',()=>createPage(parent));make('folder','フォルダ作成',folder)
  sidebar.addEventListener('contextmenu',event=>{if(event.target.closest('input'))return;contextNode=state.nodes.find(item=>item.id===event.target.closest('.tree-row')?.dataset.id);contextNode=contextNode||pages().find(item=>item.id===event.target.closest('.tree-row')?.dataset.id);if(contextNode&&!contextNode.kind)contextNode={...contextNode,kind:'page'};remove.hidden=!contextNode;remove.replaceChildren(icon('trash'),document.createTextNode(contextNode?.kind==='folder'?'フォルダを削除':'ファイルを削除'));parent=contextNode?.kind==='folder'?contextNode.id:contextNode?.parent??null;rename.hidden=contextNode?.kind!=='folder';color.hidden=rename.hidden})
  function path(id){const result=[];let node=state.nodes.find(n=>n.id===id);while(node?.parent){node=state.nodes.find(n=>n.id===node.parent);if(node)result.unshift(node.name)}return result}
  function descendants(id){const result=[id];for(let i=0;i<result.length;i++)result.push(...children(result[i]).map(n=>n.id));return result}
  return {refresh,render,path,descendants,pageParent:id=>state.nodes.find(n=>n.id===id)?.parent??null,get parent(){return parent},move,async place(id,target=parent){await refresh();if(target)await move(id,target,children(target).filter(item=>item.id!==id).length,false)}}
}
