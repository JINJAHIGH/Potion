import {icon} from './icons.js'
import {copyCode} from './shared.js'

const byId=id=>document.getElementById(id)

export function pageActions({api,preferences,savePreferences,shared,active,personal,open,openShared,publish,flush,report}){
  const favorite=byId('page-favorite'),share=byId('page-share'),link=byId('page-link')
  const label=byId('favorites-label'),list=byId('favorites')
  const updates=new BroadcastChannel('potion-favorites')
  const busy=new Set()
  const star=()=>favorite.querySelector('svg').cloneNode(true)
  label.prepend(star())
  function controls(){
    const tab=active(),unavailable=!tab||tab.loading||tab.deleting||tab.moving||tab.external
    const marked=preferences.favorites?.includes(tab?.id)??false
    const caption=marked?'お気に入りから削除':'お気に入りに追加'
    favorite.setAttribute('aria-pressed',String(marked))
    favorite.setAttribute('aria-label',caption)
    favorite.title=caption
    favorite.disabled=!!(unavailable||busy.has(tab.id))
    share.disabled=link.disabled=!!(unavailable||tab.shared?.busy)
    share.title=tab?.shared?'共有とアクセス権':'共有ページにコピー'
    link.title=tab?.shared?'共有リンクをコピー':'共有ページを作成してリンクをコピー'
    for(const button of [favorite,share,link])button.hidden=!!tab?.external
  }
  function render(){
    controls()
    list.hidden=!!preferences.favoritesCollapsed
    label.setAttribute('aria-expanded',String(!list.hidden))
    if(list.hidden)return
    const query=byId('search').value.trim().toLocaleLowerCase()
    const entries=document.createDocumentFragment()
    for(const key of preferences.favorites||[]){
      const [,workspace,id]=key.split(':')
      const info=workspace?shared.favorite(workspace,id):personal(key)
      if(!info)continue
      const title=info.title||(workspace?'共有ページ':'無題')
      if(query&&!title.toLocaleLowerCase().includes(query))continue
      const row=document.createElement('div'),button=document.createElement('button')
      const text=document.createElement('span'),remove=document.createElement('button')
      row.className='favorite-row'
      button.dataset.id=key
      button.className='page-row'
      button.title=title+(info.name?' · '+info.name:'')
      if(active()?.id===key)button.setAttribute('aria-current','true')
      text.textContent=title
      const glyph=info.icon?document.createElement('i'):icon(workspace?'person':'file')
      if(info.icon)glyph.textContent=info.icon
      button.append(glyph,text)
      button.onclick=()=>workspace?openShared(workspace,id,info.name||'共有ページ'):open(key)
      remove.className='favorite-remove'
      remove.title='お気に入りから削除'
      remove.setAttribute('aria-label',title+' をお気に入りから削除')
      remove.append(star())
      remove.disabled=busy.has(key)
      remove.onclick=()=>toggle(key,false)
      row.append(button,remove)
      entries.append(row)
    }
    if(!entries.childElementCount&&!query){
      const hint=document.createElement('span')
      hint.className='favorite-hint'
      hint.textContent='ページの ☆ で追加'
      entries.append(hint)
    }
    list.replaceChildren(entries)
  }
  async function toggle(key,enabled){
    if(busy.has(key))return
    busy.add(key)
    controls()
    try{
      const tab=active()
      if(enabled&&tab?.id===key&&!tab.shared){
        if(tab.transient)throw Error('ページにタイトルまたは本文を入力してから追加してください。')
        if(!tab.revision)await flush(tab)
        if(!tab.revision||tab.deleting)throw Error('保存済みのページを選んでください。')
      }
      const result=await api('preferences',{favorite:key,enabled})
      preferences.favorites=result.favorites
      updates.postMessage({key,enabled})
    }catch(error){report(error)}
    finally{busy.delete(key);render()}
  }
  updates.onmessage=({data})=>{
    if(typeof data?.key!=='string'||typeof data.enabled!=='boolean')return
    const keys=(preferences.favorites||[]).filter(key=>key!==data.key)
    if(data.enabled)keys.unshift(data.key)
    preferences.favorites=keys
    render()
    if(data.enabled&&data.key.startsWith('shared:'))shared.loadFavorites(true)
  }
  label.onclick=()=>{
    savePreferences({favoritesCollapsed:!preferences.favoritesCollapsed})
    render()
    if(!list.hidden)shared.loadFavorites()
  }
  favorite.onclick=()=>{
    const key=active()?.id
    if(key)toggle(key,!preferences.favorites?.includes(key))
  }
  share.onclick=()=>{
    const tab=active()
    if(tab?.shared)shared.sharePage(share,tab.shared)
    else if(tab)publish(tab.id).catch(report)
  }
  link.onclick=()=>{
    const tab=active()
    if(tab?.shared)copyCode('potion://open/'+tab.shared.code)
    else if(tab)publish(tab.id,true).catch(report)
  }
  shared.loadFavorites()
  return {controls,render,remove:key=>toggle(key,false),get busy(){return busy.size>0}}
}
