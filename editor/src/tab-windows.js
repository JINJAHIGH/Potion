import {ownsDiagram} from './diagram-window.js'
import {icon} from './icons.js'
// 本文はチャンネルに流さず、保存完了・読込完了の応答でタブの所有を移す。
const mime='application/x-potion-tab'
export function tabWindows({client,token,launch,tabs,current,flush,empty,open,create,close,closeTabs,freeze,report,notice,render,reorder}){
  const channel=new BroadcastChannel('potion-tabs'),outgoing=new Map(),incoming=new Map()
  const valid=value=>value&&/^[a-f0-9]{32}$/.test(value.id)&&typeof value.source==='string'&&typeof value.nonce==='string'
  function release(item){clearTimeout(item.timer);outgoing.delete(item.nonce);const tab=tabs.get(item.id);if(tab?.moveNonce===item.nonce){tab.moving=false;delete tab.moveNonce;freeze(item.id,false)}render()}
  function offer(id){
    if(ownsDiagram(id)){report(Error('図の編集を閉じてからタブを移動してください。'));return null}
    const tab=tabs.get(id);if(!tab||tab.temporary||tab.loading||tab.deleting||tab.moving)return null
    const item={id,source:client,nonce:crypto.randomUUID()}
    item.timer=setTimeout(()=>{if(item.target)report(Error('移動先の確認ができないため、元のタブを残しました。'));release(item)},120000)
    outgoing.set(item.nonce,item);return item
  }
  function request(data){
    if(!valid(data)||data.source===client)return
    if(tabs.has(data.id)){report(Error('移動先ですでに同じページが開かれています。先にそのタブを閉じてください。'));return}
    if(incoming.has(data.nonce))return
    const timer=setTimeout(()=>{incoming.delete(data.nonce);report(Error('タブ移動の応答がありません。元のウィンドウを確認してください。'))},120000)
    incoming.set(data.nonce,{...data,timer});channel.postMessage({...data,type:'request',target:client})
    notice('タブを移動しています…')
  }
  channel.onmessage=async({data})=>{
    if(!valid(data))return
    if(data.source===client){
      const item=outgoing.get(data.nonce);if(!item||item.id!==data.id)return
      if(data.type==='request'&&!item.target){
        item.target=data.target;const tab=tabs.get(item.id)
        if(!tab||tab.deleting||tab.moving||ownsDiagram(item.id)){channel.postMessage({...data,type:'failed',error:'元のタブがないか、図を編集中です。'});release(item);return}
        tab.moving=true;tab.moveNonce=item.nonce;freeze(item.id,true);render()
        try{const blank=empty(tab);if(!blank)await flush(tab);item.change=tab.change;channel.postMessage({...data,type:'ready',empty:blank})}
        catch(error){channel.postMessage({...data,type:'failed',error:'元のページを保存できません。'});release(item);report(error)}
      }else if(data.type==='accepted'&&item.target===data.target){
        // 読込が完了した移動先だけが、元のタブを閉じる権利を持つ。
        if(tabs.get(item.id)?.change!==item.change){release(item);report(Error('移動中に元の内容が変わったため、元のタブも残しました。'));return}
        release(item);try{await close(item.id);if(tabs.size)notice('別のウィンドウへ移動しました。')}catch(error){report(error)}
      }else if(data.type==='rejected'&&item.target===data.target){release(item);report(Error(data.error||'移動先で開けないため元のタブを残しました。'))}
      return
    }
    if(data.target!==client)return
    const item=incoming.get(data.nonce);if(!item||item.source!==data.source||item.id!==data.id)return
    if(data.type==='ready'){
      clearTimeout(item.timer);item.receiving=true
      try{if(data.empty)await create();else await open(data.id);channel.postMessage({...data,type:'accepted'});notice('タブを受け取りました。')}
      catch(error){channel.postMessage({...data,type:'rejected',error:'移動先でページを開けません。'});report(error)}finally{incoming.delete(data.nonce)}
    }else if(data.type==='failed'){clearTimeout(item.timer);incoming.delete(data.nonce);report(Error(data.error))}
  }
  function detach(id,item=offer(id)){
    if(!item)return
    const url=new URL(location.origin+'/');url.searchParams.set('transfer',item.nonce);url.searchParams.set('source',client);url.searchParams.set('page',id);url.hash=token
    const child=window.open(url.href,'potion-'+item.nonce,'popup,width=1100,height=800')
    if(!child){release(item);report(Error('別ウィンドウを開けませんでした。タブの右クリックから「別ウィンドウへ移動」をお試しください。'));return}
  }
  function bind(element,id){
    element.draggable=true
    element.ondragstart=event=>{
      if(event.target.closest('.tab-close')){event.preventDefault();return}
      const item=offer(id);if(!item){event.preventDefault();return}
      element.dataset.transfer=item.nonce;event.dataTransfer.effectAllowed='move';event.dataTransfer.setData(mime,JSON.stringify({id,source:client,nonce:item.nonce}));element.classList.add('tab-dragging')
    }
    element.ondragend=event=>{
      clearTarget()
      element.classList.remove('tab-dragging');const item=outgoing.get(element.dataset.transfer);delete element.dataset.transfer
      // 別のタブバーで受け取られた場合は、その応答を待つ。
      if(item&&event.dataTransfer.dropEffect==='none'&&!item.target&&event.screenX!==0&&event.screenY!==0&&(event.screenX<window.screenX||event.screenY<window.screenY||event.screenX>window.screenX+outerWidth||event.screenY>window.screenY+outerHeight))detach(id,item)
    }
  }
  const bar=document.getElementById('tab-bar')
  const vertical=()=>document.body.classList.contains('vertical-tabs')
  const visibleIds=()=>[...tabs.values()].filter(tab=>!tab.deleting).map(tab=>tab.id)
  // 同名の別文書や取り込んだコピーは対象外。パスから発行された外部ファイルIDだけで照合する。
  function duplicateIds(ids,id){
    const seen=new Set(),duplicates=[]
    for(const key of new Set([id,current(),...ids])){
      const tab=tabs.get(key)
      if(!tab?.external||tab.deleting||tab.external.dropped||!tab.recentId)continue
      if(seen.has(tab.recentId))duplicates.push(key)
      else seen.add(tab.recentId)
    }
    return duplicates.reverse()
  }
  let dismissMenu
  // メニューはドラッグ可否と分ける。外部ファイル・共有ページも通常の保存手順で閉じる。
  bar.addEventListener('contextmenu',event=>{
    const item=event.target.closest('.document-tab')
    if(!item)return
    event.preventDefault();event.stopPropagation()
    dismissMenu?.()
    const id=item.dataset.id,tab=tabs.get(id),ids=visibleIds(),index=ids.indexOf(id)
    if(index<0||tab.moving)return
    const menu=document.createElement('div');menu.id='tab-window-menu';menu.className='popover';menu.setAttribute('role','menu')
    menu.setAttribute('aria-label','タブの操作')
    const outside=e=>{if(!menu.contains(e.target))dismiss()}
    function dismiss(){
      menu.remove();dismissMenu=null
      document.removeEventListener('pointerdown',outside,true)
      document.removeEventListener('focusin',outside,true)
      removeEventListener('blur',dismiss);removeEventListener('resize',dismiss)
    }
    function command(label,glyph,enabled,action){
      const button=document.createElement('button')
      button.setAttribute('role','menuitem');button.disabled=!enabled;button.tabIndex=-1
      button.append(icon(glyph),label)
      button.onclick=async()=>{
        dismiss()
        if(!tabs.has(id)||tab.deleting||tab.moving)return
        try{await action()}catch(error){report(error)}
      }
      menu.append(button)
    }
    function move(step){
      const order=visibleIds(),target=order[order.indexOf(id)+step]
      if(!target)return
      reorder(id,target,step>0);render()
      item.scrollIntoView({block:'nearest',inline:'nearest'})
    }
    const down=vertical(),after=ids.slice(index+1).reverse(),others=ids.filter(key=>key!==id).reverse()
    const duplicates=duplicateIds(ids,id)
    command('別ウィンドウへ移動','export',!tab.shared&&!tab.external&&!tab.temporary&&!tab.loading&&!ownsDiagram(id),()=>detach(id))
    command(down?'上へ移動':'左へ移動',down?'up':'back',index>0,()=>move(-1))
    command(down?'下へ移動':'右へ移動',down?'down':'next',after.length,()=>move(1))
    const heading=document.createElement('div');heading.className='menu-heading';heading.textContent='タブを整理'
    menu.append(heading)
    command(down?'下のタブを閉じる':'右側のタブを閉じる',down?'down':'next',after.length,()=>closeTabs(after))
    command('他のタブを閉じる','close',others.length,()=>closeTabs(others))
    command('重複を整理','copy',duplicates.length,()=>closeTabs(duplicates))
    menu.append(document.createElement('hr'))
    command('タブを閉じる','close',true,()=>closeTabs([id]))
    document.body.append(menu)
    const rect=item.getBoundingClientRect(),keyboard=!event.clientX&&!event.clientY
    menu.style.left=Math.max(4,Math.min(keyboard?rect.left:event.clientX,innerWidth-menu.offsetWidth-4))+'px'
    menu.style.top=Math.max(4,Math.min(keyboard?rect.bottom:event.clientY,innerHeight-menu.offsetHeight-4))+'px'
    const buttons=[...menu.querySelectorAll('button:enabled')]
    function highlight(button){
      menu.style.setProperty('--item-height',button.offsetHeight+'px')
      menu.style.setProperty('--item-top',button.offsetTop+'px')
    }
    for(const button of buttons){
      button.onfocus=button.onpointerenter=()=>highlight(button)
    }
    menu.onkeydown=e=>{
      const i=buttons.indexOf(document.activeElement)
      if(e.key==='Escape'){dismiss();item.querySelector('.tab-select').focus()}
      else if(e.key==='ArrowDown')buttons[(i+1)%buttons.length].focus()
      else if(e.key==='ArrowUp')buttons[(i+buttons.length-1)%buttons.length].focus()
      else if(e.key==='Home')buttons[0].focus()
      else if(e.key==='End')buttons.at(-1).focus()
      else return
      e.stopPropagation();e.preventDefault()
    }
    dismissMenu=dismiss
    document.addEventListener('pointerdown',outside,true)
    document.addEventListener('focusin',outside,true)
    addEventListener('blur',dismiss);addEventListener('resize',dismiss)
    buttons[0].focus({preventScroll:true})
  })
  function clearTarget(){
    bar.classList.remove('tab-drop-target')
    bar.querySelector('[data-insert]')?.removeAttribute('data-insert')
  }
  function afterTab(event,tab){
    const rect=tab.getBoundingClientRect()
    return vertical()?event.clientY>=rect.top+rect.height/2:event.clientX>=rect.left+rect.width/2
  }
  bar.ondragover=event=>{
    if(!event.dataTransfer.types.includes(mime))return
    event.preventDefault();event.dataTransfer.dropEffect='move';clearTarget()
    const source=bar.querySelector('.tab-dragging'),target=event.target.closest('.document-tab')
    if(!source)bar.classList.add('tab-drop-target')
    else if(target&&target!==source)target.dataset.insert=afterTab(event,target)?'after':'before'
  }
  bar.ondragleave=event=>{if(!bar.contains(event.relatedTarget))clearTarget()}
  bar.ondrop=event=>{
    if(!event.dataTransfer.types.includes(mime))return
    event.preventDefault();clearTarget()
    try{
      const data=JSON.parse(event.dataTransfer.getData(mime))
      if(data.source!==client)return request(data)
      const item=outgoing.get(data.nonce),target=event.target.closest('.document-tab')
      if(!item||item.id!==data.id||item.target)return
      // 挿入先によっては移動元のDOMが付け替わり、dragendが届かない。
      bar.querySelector('.tab-dragging')?.classList.remove('tab-dragging')
      if(target)reorder(item.id,target.dataset.id,afterTab(event,target))
      release(item)
    }catch{report(Error('このタブは移動できません。'))}
  }
  addEventListener('pagehide',()=>{for(const item of outgoing.values())clearTimeout(item.timer);for(const item of incoming.values()){clearTimeout(item.timer);channel.postMessage({...item,timer:undefined,target:client,type:'rejected',error:'移動先のウィンドウが閉じられました。'})}channel.close()})
  return {bind,detach,get busy(){return incoming.size>0||[...outgoing.values()].some(item=>item.target)},start(){if(launch.nonce)request({id:launch.id,source:launch.source,nonce:launch.nonce})}}
}
