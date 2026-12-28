import {icon} from './icons.js'
import {foldBranch} from './sidebar.js'
export function createTree({api,pages,current,title,openPage,publishPage,protection,createPage,deletePage,preferences,savePreferences,report}){
  const nav=document.getElementById('pages'),sidebar=document.getElementById('sidebar'),menu=document.getElementById('sidebar-menu')
  let state={nodes:[],revision:null},parent=null,dragged=null,contextNode=null
  const collapsed=new Set(preferences.collapsedFolders||[])
  let confirmed=state, pending=[], tail=Promise.resolve(), removed=new Set()
  function apply(base,action){
    const value=structuredClone(base),nodes=value.nodes
    let node=nodes.find(n=>n.id===action.id)
    if(action.operation==='folder'){node={id:action.id,kind:'folder',name:action.name,parent:action.parent};nodes.push(node)}
    else if(!node)throw Error('操作するページが見つかりません。')
    else if(action.operation==='rename')node.name=action.name
    else if(action.operation==='color')node.color=action.color
    else if(action.operation==='move'){
      let ancestor=action.parent
      while(ancestor){if(ancestor===node.id)throw Error('フォルダを自分の中へ移動できません。');ancestor=nodes.find(n=>n.id===ancestor)?.parent}
      nodes.splice(nodes.indexOf(node),1);node.parent=action.parent
      const siblings=nodes.filter(n=>n.parent===action.parent),at=siblings[action.index]
      nodes.splice(at?nodes.indexOf(at):siblings.length?nodes.indexOf(siblings.at(-1))+1:nodes.length,0,node)
    }
    value.id=node.id;return value
  }
  function rebuild(){state=confirmed;for(const action of pending){try{state=apply(state,action)}catch{}}render()}
  function refresh(){const task=tail.catch(()=>{}).then(async()=>{confirmed=await api('tree');rebuild()});tail=task;return task}
  function update(action){
    if(action.operation==='folder')action.id=crypto.randomUUID().replaceAll('-','')
    state=apply(state,action);pending.push(action);render()
    const task=tail.catch(()=>{}).then(async()=>{
      try{confirmed=await api('tree',{revision:confirmed.revision,action});return confirmed}
      catch(error){try{confirmed=await api('tree')}catch{}throw error}
      finally{pending=pending.filter(a=>a!==action);rebuild()}
    });tail=task;return task
  }
  const children=id=>[...state.nodes,...pages().filter(p=>!state.nodes.some(n=>n.id===p.id)).map(p=>({id:p.id,kind:'page',parent:p.parent??null}))].filter(node=>node.parent===id&&!removed.has(node.id))
  function toggle(id){
    collapsed.has(id)?collapsed.delete(id):collapsed.add(id)
    savePreferences({collapsedFolders:[...collapsed]})
    foldBranch(nav,id,!collapsed.has(id),render)
  }
  async function folder(){const name=prompt('フォルダ名','新しいフォルダ');if(!name?.trim())return;const action={operation:'folder',name:name.trim(),parent};const task=update(action);parent=action.id;collapsed.delete(parent);render();try{await task}catch(error){parent=null;throw error}}
  async function move(id,targetParent,index,reveal=true){
    if(targetParent&&reveal){collapsed.delete(targetParent);savePreferences({collapsedFolders:[...collapsed]})}
    // 新規ページの登録直後、再取得より先にドラッグされた場合も位置を反映する。
    if(!state.nodes.some(node=>node.id===id))await refresh()
    await update({operation:'move',id,parent:targetParent,index})
  }
  function render(){
    window.Note.refreshOutline?.();nav.replaceChildren();const pageMap=new Map(pages().map(page=>[page.id,page]))
    function branch(id,depth){for(const node of children(id)){
      if(node.kind==='page'&&!pageMap.has(node.id))continue
      const row=document.createElement('div');row.className='tree-row';row.dataset.id=node.id;row.dataset.kind=node.kind;row.style.setProperty('--depth',depth);row.draggable=true;row.setAttribute('role','treeitem')
      const button=document.createElement('button');button.className=node.kind==='page'?'page-row':'folder-row';button.dataset.id=node.id;button.title=node.kind==='folder'?node.name:title(node.id)
      const label=document.createElement('span');label.className='tree-label';label.textContent=button.title
      if(node.kind==='folder'){
        const expanded=!collapsed.has(node.id);button.append(icon('right'),icon(expanded?'folderOpen':'folder'),label);button.querySelectorAll('svg')[1].style.color=node.color||'';row.setAttribute('aria-expanded',String(expanded));button.onclick=()=>{parent=node.id;toggle(node.id)}
      }else{
        const page=pageMap.get(node.id),emoji=window.Note.tabInfo(node.id).icon||page.icon
        if(page.protected){
          const lock=document.createElement('span');lock.className='page-lock';lock.textContent='🔒';button.append(lock)
        }
        const symbol=emoji?document.createElement('span'):icon('file')
        if(emoji)symbol.textContent=emoji
        symbol.classList.add('page-symbol')
        button.append(symbol,label)
        button.setAttribute('aria-current',String(current()===node.id))
        button.onclick=()=>{parent=node.parent;openPage(node.id)}
      }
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
  const color=make('font','フォルダの色を変更',()=>{
    const id=contextNode.id,dialog=document.createElement('dialog');dialog.className='settings-dialog color-dialog'
    const title=document.createElement('h2');title.textContent='フォルダの色';dialog.append(title)
    for(const [name,value] of [['グレー','#807b88'],['赤','#d95656'],['オレンジ','#d58a35'],['黄','#b6a22c'],['緑','#4a996b'],['青','#458bc4'],['紫','#7952dc']]){
      const button=document.createElement('button');button.title=name;button.setAttribute('aria-label',name);button.style.color=value;button.append(icon('folder'));button.onclick=()=>{dialog.close();update({operation:'color',id,color:value}).catch(report)};dialog.append(button)
    }
    const close=document.createElement('button');close.textContent='キャンセル';close.onclick=()=>dialog.close();dialog.append(close);dialog.onclose=()=>dialog.remove();document.body.append(dialog);dialog.showModal()
  })
  const remove=make('trash','ファイルを削除',()=>deletePage(contextNode))
  const protect=make('file','パスワードで保護',()=>protection(contextNode.id,'protect'))
  const publish=make('link','共有ページにコピー',()=>publishPage(contextNode.id))
  const unlock=make('file','保護を解除',()=>protection(contextNode.id,'unlock'))
  const unprotect=make('file','保護を削除',()=>protection(contextNode.id,'unprotect'))
  make('file','ファイル作成',()=>createPage(parent));make('folder','フォルダ作成',folder)
  sidebar.addEventListener('contextmenu',event=>{if(event.target.closest('input'))return;contextNode=state.nodes.find(item=>item.id===event.target.closest('.tree-row')?.dataset.id);contextNode=contextNode||pages().find(item=>item.id===event.target.closest('.tree-row')?.dataset.id);if(contextNode&&!contextNode.kind)contextNode={...contextNode,kind:'page'};remove.hidden=!contextNode;remove.replaceChildren(icon('trash'),document.createTextNode(contextNode?.kind==='folder'?'フォルダを削除':'ファイルを削除'));parent=contextNode?.kind==='folder'?contextNode.id:contextNode?.parent??null;rename.hidden=contextNode?.kind!=='folder';color.hidden=rename.hidden})
  document.addEventListener('keydown',event=>{if(!menu.hidden&&!remove.hidden&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&event.key.toLowerCase()==='d'&&!event.target.closest('input,textarea')){event.preventDefault();event.stopPropagation();remove.click()}},true)
  sidebar.addEventListener('contextmenu',event=>{
    const page=contextNode?.kind==='page',locked=pages().find(p=>p.id===contextNode?.id)?.protected
    publish.hidden=!page
    protect.hidden=!page||!!locked;unlock.hidden=unprotect.hidden=!page||!locked
    menu.style.top=Math.max(8,Math.min(event.clientY,innerHeight-menu.getBoundingClientRect().height-8))+'px'
  })
  function path(id){const result=[];let node=state.nodes.find(n=>n.id===id);while(node?.parent){node=state.nodes.find(n=>n.id===node.parent);if(node)result.unshift(node.name)}return result}
  function descendants(id){const result=[id];for(let i=0;i<result.length;i++)result.push(...children(result[i]).map(n=>n.id));return result}
  function reveal(id,index){
    const ancestors=[]
    let node=state.nodes.find(n=>n.id===id)
    while(node?.parent){node=state.nodes.find(n=>n.id===node.parent);if(node)ancestors.unshift(node)}
    if(!ancestors[index])return
    for(const item of ancestors.slice(0,index+1))collapsed.delete(item.id)
    parent=ancestors[index].id;savePreferences({collapsedFolders:[...collapsed]});render()
    const row=[...nav.querySelectorAll('.folder-row')].find(b=>b.dataset.id===parent)
    row?.focus();row?.scrollIntoView({block:'nearest'})
  }
  return {refresh,render,path,reveal,descendants,rootFolder(){parent=null;return folder()},get busy(){return pending.length>0},settled:()=>tail.catch(()=>{}),hide:ids=>{for(const id of ids)removed.add(id);render()},show:ids=>{for(const id of ids)removed.delete(id);render()},pageParent:id=>state.nodes.find(n=>n.id===id)?.parent??null,get parent(){return parent},move,async place(id,target=parent){await refresh();if(target)await move(id,target,children(target).filter(item=>item.id!==id).length,false)}}
}
