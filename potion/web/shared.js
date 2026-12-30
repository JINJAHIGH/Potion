import {icon,iconButton} from './icons.js'
import {foldBranch} from './sidebar.js'
import {el,formDialog,roleLabels,trashPage,restoreTrash} from './shared-dialogs.js'

const byId=id=>document.getElementById(id)
const canWrite=item=>['editor','owner'].includes(item.role)

// フォーカスを持つ操作メニューはサイドバーのスクロール領域の外で表示する。
function actionMenu(report){
  const menu=byId('shared-menu')
  let trigger,origin
  function hide(restore=false){
    if(menu.hidden)return
    menu.hidden=true
    trigger.setAttribute('aria-expanded','false')
    if(restore)trigger.focus({preventScroll:true})
    menu.dispatchEvent(new Event('dismiss'))
  }
  document.addEventListener('pointerdown',event=>{
    if(!menu.contains(event.target)&&!trigger?.contains(event.target))hide()
  })
  document.addEventListener('focusin',event=>{
    if(!menu.contains(event.target)&&!trigger?.contains(event.target))hide()
  })
  window.addEventListener('resize',()=>hide())
  // 押された行を表示範囲へスクロールした通知が、メニュー表示後に届くことがある。
  byId('sidebar').addEventListener('scroll',()=>{
    if(!menu.hidden&&Math.abs(trigger.getBoundingClientRect().top-origin)>1)hide()
  },true)
  menu.oncontextmenu=event=>event.stopPropagation()
  menu.onkeydown=event=>{
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();hide(true);return}
    if(!['ArrowDown','ArrowUp'].includes(event.key))return
    event.preventDefault()
    const buttons=[...menu.querySelectorAll('button')],delta=event.key==='ArrowUp'?-1:1
    buttons[(buttons.indexOf(event.target)+delta+buttons.length)%buttons.length].focus()
  }
  return (anchor,actions)=>{
    if(!menu.hidden&&anchor===trigger){hide(true);return}
    hide()
    trigger=anchor
    trigger.setAttribute('aria-expanded','true')
    menu.replaceChildren()
    for(const [id,symbol,title,run] of actions){
      if(id==='label'){const heading=el('div',title);heading.className='menu-heading';menu.append(heading);continue}
      if(id==='divider'){menu.append(el('hr'));continue}
      const button=el('button',title)
      button.prepend(icon(symbol));button.dataset.action=id
      button.onclick=async()=>{
        hide(true)
        try{await run()}catch(error){report(error)}
      }
      menu.append(button)
    }
    const rect=(anchor.offsetWidth?anchor:anchor.parentElement).getBoundingClientRect()
    origin=rect.top
    menu.hidden=false
    menu.style.left=Math.max(8,Math.min(rect.right-menu.offsetWidth,innerWidth-menu.offsetWidth-8))+'px'
    menu.style.top=Math.max(8,rect.bottom+menu.offsetHeight+12>innerHeight?rect.top-menu.offsetHeight-4:rect.bottom+4)+'px'
    menu.querySelector('button').focus({preventScroll:true})
  }
}

export async function copyCode(code,label=code.startsWith('potion://')?'起動リンク':'共有コード'){
  try{await navigator.clipboard.writeText(code);window.Note.error(label+'をコピーしました')}
  catch{
    const dialog=formDialog(label,'Ctrl+C でコピーしてください。')
    const input=dialog.field('code',label)
    input.readOnly=true;input.value=code;dialog.show();input.select()
  }
}

export function initShared({api,notice,open,folder,current,link,preferences,savePreferences,removed,renamed,newPage,temporary,changed}){
  const label=byId('shared-label'),nav=byId('shared-pages')
  const report=error=>notice(error.message),menu=actionMenu(report)
  const workspaces=new Map(),expanded=new Set(),loading=new Map()
  const visiblePages=new Map()
  let busy=0,selected
  const read=workspace=>api('shared',{action:'tree',workspace})
  function remember(tree){
    const previous=workspaces.get(tree.id)?.nodes
    workspaces.set(tree.id,tree)
    if(!previous)return
    const visible=new Set(tree.nodes.map(node=>node.id))
    const hidden=previous.filter(node=>node.kind==='page'&&!visible.has(node.id))
    if(hidden.length)removed(tree.id,hidden.map(node=>node.id))
  }

  // 展開・検索・お気に入り表示に必要な共有先だけを読み込む。
  // お気に入りと検索が同時に開かれた場合も、進行中の取得結果を一緒に待つ。
  function refresh(id){
    if(loading.has(id))return loading.get(id)
    const pending=reload(id)
    loading.set(id,pending)
    draw()
    return pending
  }
  async function reload(id){
    const before=workspaces.get(id)
    try{
      const tree=await read(id)
      if(workspaces.get(id)===before)remember(tree)
    }catch(error){
      if(workspaces.get(id)===before)workspaces.set(id,{id,name:before.name})
      throw error
    }finally{
      loading.delete(id)
      if(expanded.has(id)&&workspaces.get(id)?.nodes)foldBranch(nav,id,true,draw)
      else draw()
    }
  }
  function showSection(show){
    label.parentElement.hidden=!workspaces.size
    nav.hidden=!show||!workspaces.size
    label.setAttribute('aria-expanded',String(show))
    if(!!preferences.sharedCollapsed===show)savePreferences({sharedCollapsed:!show})
  }
  function reveal(tree,openTarget=true){
    remember(tree)
    expanded.add(tree.id)
    showSection(true)
    const target=tree.nodes.find(node=>node.id===tree.target)
    for(let item=target;item;item=tree.nodes.find(n=>n.id===item.parent)){
      if(item.kind==='folder')expanded.add(item.id)
    }
    draw()
    nav.querySelector(`[data-id="${tree.target||tree.id}"]`)?.scrollIntoView({block:'nearest'})
    if(openTarget&&target?.kind==='page')open(tree.id,target.id,tree.name)
  }
  async function update(action,values){
    busy++
    try{
      const result=await api('shared',{action,...values})
      reveal(result,!['rename','move','reorder'].includes(action))
      return result
    }
    finally{busy--}
  }
  function create(action,tree,parent=null){
    const join=action==='join',page=action==='create-page'
    const title={create:'ワークスペースを作成',join:'共有コードで参加',folder:'新しいフォルダ', 'create-page':'新しい共有ページ'}[action]
    const hint=join?'同じ共有先を使うメンバーから受け取った共有コードまたは起動リンクを貼り付けてください。参加するとワークスペース全体を編集・削除できます。':
      tree?'作成先　'+tree.name+(parent?' / '+parent.name:''):
      '共有コードで参加した全員が、ワークスペース内のページとフォルダを編集・削除できます。'
    const dialog=formDialog(title,hint,join?'参加':'作成')
    const input=dialog.field(join?'code':'name',join?'共有コード':page?'ページ名':tree?'フォルダ名':'ワークスペース名')
    input.maxLength=join?100:120
    dialog.show(()=>{
      const name=input.value.trim()
      if(!name)throw Error(join?'共有コードを入力してください。':'名前を入力してください。')
      if(join)return update(action,{code:name.replace(/^potion:\/\/open\/(POT-[a-f0-9-]+)\/?$/i,'$1')})
      if(!tree)return update(action,{name})
      const data=page?{document:window.Note.fromText('',name),assets:{}}:{name}
      return update(action,{workspace:tree.id,parent:parent?.id??null,...data})
    })
  }
  async function publish(document,assets,copyLink=false){
    await listing
    const publishTo=async(workspace,parent=null)=>{
      const result=await update('create-page',{workspace,parent,document,assets})
      if(copyLink)await link(result.nodes.find(node=>node.id===result.target).code)
    }
    if(!workspaces.size){
      const dialog=formDialog('共有先を作成','個人ページを残し、新しいワークスペースにコピーします。共有コードで参加した全員が編集・削除できます。','作成して共有')
      const input=dialog.field('name','ワークスペース名')
      input.maxLength=120
      dialog.show(async()=>{
        const tree=await update('create',{name:input.value.trim()})
        await publishTo(tree.id)
      })
      return
    }
    const dialog=formDialog(copyLink?'共有リンクを作成':'共有ページにコピー',
      '個人ページを残し、コピー先のアクセス権が適用される共有ページを作成します。'+(copyLink?'作成した共有ページの起動リンクをコピーします。':''),
      copyLink?'共有してリンクをコピー':'コピー')
    const workspace=dialog.field('workspace','ワークスペース',[...workspaces.values()].map(t=>[t.id,t.name]))
    const parent=dialog.field('parent','フォルダ',[])
    parent.required=false
    let sequence=0
    workspace.onchange=async()=>{
      const request=++sequence
      const id=workspace.value
      dialog.submit.disabled=parent.disabled=true
      parent.replaceChildren()
      dialog.status.textContent='一覧を読み込んでいます…'
      try{
        const tree=await read(id)
        if(request!==sequence)return
        if(canWrite(tree))parent.add(new Option('最上位',''))
        const folders=new Map(tree.nodes.filter(n=>n.kind==='folder').map(n=>[n.id,n]))
        for(const entry of folders.values()){
          if(!canWrite(entry))continue
          const path=[]
          for(let item=entry;item;item=folders.get(item.parent))path.unshift(item.name)
          parent.add(new Option(path.join(' / '),entry.id))
        }
        if(!parent.length)throw Error('このワークスペースでは閲覧のみ可能です。')
        dialog.submit.disabled=parent.disabled=false;dialog.status.textContent=''
      }catch(error){if(request===sequence)dialog.status.textContent=error.message}
    }
    dialog.show(()=>publishTo(workspace.value,parent.value||null))
    workspace.onchange()
  }

  const actions=[
    ['create','cubes','新しいワークスペース',()=>create('create')],
    ['join','link','共有コードで参加',()=>create('join')]
  ]
  function ancestors(tree,parent,items=new Map(tree.nodes.map(item=>[item.id,item]))){
    const path=[tree]
    for(let item=items.get(parent);item;item=items.get(item.parent))path.splice(1,0,item)
    return path
  }
  function pathFor(state,index){
    const tree=workspaces.get(state.workspace)
    if(!tree?.nodes)return [state.name]
    const page=tree.nodes.find(n=>n.id===state.id)
    const path=ancestors(tree,page?.parent)
    if(path[index]){
      showSection(true)
      for(const item of path.slice(0,index+1))expanded.add(item.id)
      draw()
      const row=nav.querySelector('[data-id="'+path[index].id+'"] button')
      row?.focus();row?.scrollIntoView({block:'nearest'})
    }
    return path.map(item=>item.name)
  }
  function organize(items,tree,node){
    const args={workspace:tree.id,id:node.id,structure:tree.structure}
    const lookup=new Map(tree.nodes.map(item=>[item.id,item]))
    const path=item=>ancestors(tree,item.parent,lookup).map(entry=>entry.name).concat(item.name).join(' / ')
    const branch=new Set([node.id])
    for(const item of tree.nodes)if(branch.has(item.parent))branch.add(item.id)
    const page=node.kind==='page'
    if(canWrite(node)){
      items.push(['rename','edit','名前を変更',()=>{
        const label=page?'ページ名':'フォルダ名'
        const dialog=formDialog(label+'を変更',path(node),'変更')
        const input=dialog.field('name',label)
        input.value=node.name;input.maxLength=120
        dialog.show(async()=>{
          const name=input.value.trim()
          if(!name||name.length>120)throw Error('名前は1～120文字で入力してください。')
          if(name===node.name)return
          await update('rename',{...args,name,revision:node.revision})
          if(page)await renamed(tree.id,node.id)
        })
        input.select()
      }])
      items.push(['divider'])
    }
    if(tree.role==='owner'){
      const destinations=tree.nodes.filter(n=>n.kind==='folder'&&!branch.has(n.id)&&n.id!==node.parent).map(n=>[n.id,path(n)])
      if(node.parent)destinations.unshift(['root',tree.name+'（直下）'])
      if(destinations.length)items.push(['move','folder','別の階層へ移動',()=>{
        const dialog=formDialog('移動先を選択',path(node)+' を移動します。','移動')
        const select=dialog.field('parent','移動先',destinations)
        dialog.show(()=>update('move',{...args,parent:select.value==='root'?null:select.value}))
      }])
      const siblings=tree.nodes.filter(n=>n.parent===node.parent)
      const index=siblings.indexOf(node)
      if(index>0)items.push(['up','up','上へ移動',()=>update('reorder',{...args,direction:-1})])
      if(index+1<siblings.length)items.push(['down','arrowDown','下へ移動',()=>update('reorder',{...args,direction:1})])
    }
    items.push(['path','copy','パスをコピー',()=>copyCode(path(node),'パス')])
    if(node.kind==='folder'&&branch.size>1){
      const folders=tree.nodes.filter(item=>branch.has(item.id)&&item.kind==='folder')
      const close=folders.every(item=>expanded.has(item.id))
      items.push(['branch',close?'right':'down',close?'配下をすべて折りたたむ':'配下をすべて展開',()=>{
        for(const item of folders)close?expanded.delete(item.id):expanded.add(item.id)
        draw()
      }])
    }
  }
  function chooseIcon(item){
    const dialog=formDialog('アイコンを変更','自分のサイドバーに表示します。空欄にすると元に戻ります。','変更')
    const input=dialog.field('icon','絵文字または記号')
    input.required=false;input.maxLength=32
    input.value=preferences.sharedIcons?.[item.id]||''
    dialog.show(()=>{
      const sharedIcons={...preferences.sharedIcons}
      if(input.value.trim())sharedIcons[item.id]=input.value.trim()
      else delete sharedIcons[item.id]
      savePreferences({sharedIcons});draw()
    })
    input.select()
  }
  function removeProject(tree,erase){
    const title=erase?'プロジェクトを削除':'プロジェクトから脱退'
    const dialog=formDialog(title,'「'+tree.name+'」'+(erase?
      'を本当に削除しますか？全員が開けなくなります。共有先に本文と履歴は残ります。':
      'から脱退しますか？共有コードで再参加できます。'),erase?'削除':'脱退')
    if(erase)dialog.submit.classList.add('shared-danger')
    dialog.show(async()=>{
      busy++
      try{
        await api('shared',{action:erase?'delete-project':'leave-project',workspace:tree.id,structure:tree.structure})
        workspaces.delete(tree.id);expanded.delete(tree.id)
        const favorites=(preferences.favorites||[]).filter(key=>!key.startsWith('shared:'+tree.id+':'))
        savePreferences({favorites})
        removed(tree.id)
        draw()
      }finally{busy--}
    })
  }
  function nodeMenu(trigger,tree,node){
    const items=[['refresh','redo','一覧を更新',()=>refresh(tree.id)],['divider']]
    if((!node||node.kind==='folder')&&canWrite(node||tree)){
      items.push(['create-page','file','新しい共有ページ',()=>create('create-page',tree,node)],
        ['folder','folder','新しいフォルダ',()=>create('folder',tree,node)],['divider'])
    }
    const code=node?.code||tree.code
    items.push(['copy','copy','共有コードをコピー',()=>copyCode(code)],
      ['link','link','起動リンクをコピー',()=>link(code)],['divider'],
      ['icon','smile','アイコンを変更',()=>chooseIcon(node||tree)])
    if(node){
      organize(items,tree,node)
      if(canWrite(node))items.push(['divider'],['delete','trash','削除（ゴミ箱へ移動）',()=>trashPage(tree,node,update)])
    }else{
      if(tree.role==='owner')items.push(['trash','undo','削除した項目を復元',async()=>restoreTrash(await read(tree.id),update)])
      items.push(['divider'],['leave-project','leave','プロジェクトから脱退',()=>removeProject(tree,false)])
      if(tree.role==='owner')items.push(['delete-project','trash','プロジェクトを削除',()=>removeProject(tree,true)])
    }
    menu(trigger,items)
  }
  function appendRow(tree,node,depth,unread){
    const item=node||tree,kind=node?.kind||'workspace',page=kind==='page',shown=expanded.has(item.id)
    const row=el('div'),button=el('button'),more=el('button'),text=el('span',item.name)
    row.className='tree-row';row.dataset.id=item.id;row.dataset.kind=kind
    row.style.setProperty('--depth',depth)
    text.className='tree-label';button.title=item.name
    button.className=page?'page-row':'folder-row'
    const custom=preferences.sharedIcons?.[item.id]||item.icon
    if(page){
      const glyph=custom?el('span',custom):icon('file')
      glyph.classList.add('page-symbol')
      button.append(glyph,text)
      visiblePages.set('shared:'+tree.id+':'+item.id,button)
      button.onclick=()=>open(tree.id,item.id,tree.name)
    }else{
      button.append(icon('right'),custom?el('span',custom):icon(!node?'cubes':shown?'folderOpen':'folder'),text)
      button.setAttribute('aria-expanded',String(shown))
      button.onclick=()=>{
        if(shown)expanded.delete(item.id)
        else expanded.add(item.id)
        if(!node&&!shown)refresh(tree.id).catch(report)
        else foldBranch(nav,item.id,!shown,draw)
      }
    }
    if(item.role)button.title+=' · '+roleLabels[item.role]
    if(unread){
      const badge=el('span',page?'':String(unread))
      badge.className='shared-unread'
      badge.setAttribute('aria-hidden','true')
      button.append(badge)
      button.title+=page?' · 未読':' · 未読 '+unread+'件'
      button.setAttribute('aria-label',button.title)
      row.dataset.unread='true'
    }
    more.className='shared-more';more.setAttribute('aria-expanded','false')
    iconButton(more,'more',item.name+' の操作')
    more.onclick=async()=>{
      let workspace=workspaces.get(tree.id)
      if(!workspace.nodes){
        // 未展開のワークスペースにも、実際の権限に応じたメニューを出す。
        if(more.hasAttribute('aria-busy'))return
        more.focus({preventScroll:true})
        more.setAttribute('aria-busy','true')
        try{workspace=await read(tree.id)}
        catch(error){
          report(error)
          if(more.isConnected)menu(more,[
            ['refresh','redo','一覧を更新',()=>refresh(tree.id)],['divider'],
            ['leave-project','leave','プロジェクトから脱退',()=>removeProject(tree,false)]
          ])
          return
        }
        finally{more.removeAttribute('aria-busy')}
        if(!more.isConnected||document.activeElement!==more)return
        workspaces.set(tree.id,workspace)
      }
      nodeMenu(more,workspace,node)
    }
    row.oncontextmenu=event=>{event.stopPropagation();event.preventDefault();more.click()}
    row.append(button,more);nav.append(row)
  }
  function render(){
    const button=visiblePages.get(current())
    if(selected===button)return
    selected?.removeAttribute('aria-current')
    selected=button
    selected?.setAttribute('aria-current','true')
  }
  function draw(){
    const focus=document.activeElement?.closest('#shared-pages .tree-row')
    visiblePages.clear();nav.replaceChildren()
    showSection(!preferences.sharedCollapsed)
    for(const tree of workspaces.values()){
      // 子は必ず親の後ろに並ぶ。本文を開かず、子から親へ未読数を集計する。
      const unread=new Map()
      for(let i=(tree.nodes?.length||0)-1;i>=0;i--){
        const node=tree.nodes[i],count=node.kind==='page'?Number(node.unread):unread.get(node.id)
        if(count){
          unread.set(node.id,count)
          unread.set(node.parent,(unread.get(node.parent)||0)+count)
        }
      }
      appendRow(tree,null,0,unread.get(null))
      if(!expanded.has(tree.id))continue
      if(loading.has(tree.id)||!tree.nodes){
        const text=el('span',loading.has(tree.id)?'一覧を読み込んでいます…':'一覧を再取得してください')
        text.className='shared-empty';nav.append(text);continue
      }
      if(!tree.nodes.length){
        const canCreate=canWrite(tree)
        const empty=el(canCreate?'button':'span',canCreate?'新しい共有ページ':'共有ページはありません')
        empty.className='shared-empty'
        if(canCreate){empty.prepend(icon('plus'));empty.onclick=()=>create('create-page',tree)}
        nav.append(empty)
      }
      const children=new Map()
      for(const node of tree.nodes){
        if(!children.has(node.parent))children.set(node.parent,[])
        children.get(node.parent).push(node)
      }
      function branch(parent,depth){
        for(const node of children.get(parent)||[]){
          appendRow(tree,node,depth,unread.get(node.id))
          if(node.kind==='folder'&&expanded.has(node.id))branch(node.id,depth+1)
        }
      }
      branch(null,1)
    }
    render()
    window.Note.refreshOutline?.()
    changed?.()
    if(focus)nav.querySelector(`[data-id="${focus.dataset.id}"] button`)?.focus({preventScroll:true})
  }
  byId('new-page-menu').onclick=event=>menu(event.currentTarget,[
    ['label',null,'個人環境'],
    ['new-page','file','新しいページ',newPage],
    ['temporary','private','新しい一時ページ',temporary],
    ['private-folder','folder','新しいフォルダ',folder],
    ['divider'],['label',null,'共有環境'],...actions])
  byId('shared-add').onclick=event=>menu(event.currentTarget,actions)
  label.onclick=()=>showSection(nav.hidden)
  showSection(!preferences.sharedCollapsed)
  for(const area of [label.parentElement,nav])area.oncontextmenu=event=>{
    event.preventDefault();event.stopPropagation();menu(byId('shared-add'),actions)
  }
  const listing=api('shared',{action:'list'}).then(result=>{
    for(const tree of result.workspaces)if(!workspaces.has(tree.id))workspaces.set(tree.id,tree)
    draw()
  }).catch(report)
  function saved(workspace,id,name,icon,revision,previousRevision){
    const page=workspaces.get(workspace)?.nodes?.find(node=>node.id===id)
    if(!page)return
    // 読込みの途中で一覧の方が先に更新された場合、新しい版の未読を消さない。
    if(page.revision!==revision&&page.revision!==previousRevision){
      if(expanded.has(workspace))refresh(workspace).catch(report)
      return
    }
    const changed=page.unread||page.name!==name||page.icon!==icon
    Object.assign(page,{name,icon,revision,unread:false})
    if(changed)draw()
  }
  function sharePage(trigger,state){
    const items=[
      ['link','link','共有リンクをコピー',()=>link(state.code)],
      ['copy','copy','共有コードをコピー',()=>copyCode(state.code)]
    ]
    menu(trigger,items)
  }
  // 参加先のうち、お気に入りに含まれるワークスペースの一覧だけを一度取得する。
  const requested=new Set()
  async function loadFavorites(reload=false){
    await listing
    if(reload){
      try{
        const result=await api('shared',{action:'list'})
        for(const tree of result.workspaces)if(!workspaces.has(tree.id))workspaces.set(tree.id,tree)
      }catch{return}
    }
    for(const key of preferences.favorites||[]){
      if(preferences.favoritesCollapsed)return
      const id=key.split(':')[1],tree=workspaces.get(id)
      if(!tree||tree.nodes||requested.has(id))continue
      requested.add(id)
      await refresh(id).catch(()=>{})
    }
  }
  function favorite(workspace,id){
    const tree=workspaces.get(workspace)
    const page=tree?.nodes?.find(n=>n.id===id&&n.kind==='page')
    if(tree?.nodes&&!page)return null
    return {name:tree?.name,title:page?.name,icon:page?.icon}
  }
  function searchEntries(){
    const result=[]
    for(const tree of workspaces.values()){
      if(!tree.nodes)continue
      const folders=new Map(tree.nodes.filter(n=>n.kind==='folder').map(n=>[n.id,n]))
      for(const item of tree.nodes){
        if(item.kind!=='page')continue
        const path=[]
        for(let parent=folders.get(item.parent);parent;parent=folders.get(parent.parent))path.unshift(parent.name)
        result.push({id:'shared:'+tree.id+':'+item.id,title:item.name,icon:item.icon,
          path:[tree.name,...path].join(' / '),open:()=>open(tree.id,item.id,tree.name)})
      }
    }
    return result
  }
  async function loadSearch(active){
    await listing
    let failed=false
    for(const [id,tree] of workspaces){
      if(!active())break
      if(!tree.nodes)await refresh(id).catch(()=>{failed=true})
    }
    return failed
  }
  return {menu,render,publish,pathFor,saved,sharePage,loadFavorites,favorite,searchEntries,loadSearch,join:code=>update('join',{code}),get busy(){return busy>0}}
}
