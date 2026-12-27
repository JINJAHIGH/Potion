import {ownsDiagram} from './diagram-window.js'
// 本文はチャンネルに流さず、保存完了・読込完了の応答でタブの所有を移す。
const mime='application/x-potion-tab'
export function tabWindows({client,token,launch,tabs,current,flush,empty,open,create,close,freeze,report,notice,render,reorder}){
  const channel=new BroadcastChannel('potion-tabs'),outgoing=new Map(),incoming=new Map()
  const valid=value=>value&&/^[a-f0-9]{32}$/.test(value.id)&&typeof value.source==='string'&&typeof value.nonce==='string'
  function release(item){clearTimeout(item.timer);outgoing.delete(item.nonce);const tab=tabs.get(item.id);if(tab?.moveNonce===item.nonce){tab.moving=false;delete tab.moveNonce;freeze(item.id,false)}render()}
  function offer(id){
    if(ownsDiagram(id)){report(Error('図の編集を閉じてからタブを移動してください。'));return null}
    const tab=tabs.get(id);if(!tab||tab.loading||tab.deleting||tab.moving)return null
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
    element.oncontextmenu=event=>{event.preventDefault();event.stopPropagation();showMenu(id,event.clientX,event.clientY)}
  }
  function showMenu(id,x,y){
    document.getElementById('tab-window-menu')?.remove()
    const menu=document.createElement('div');menu.id='tab-window-menu';menu.className='popover';menu.setAttribute('role','menu')
    const button=document.createElement('button');button.textContent='別ウィンドウへ移動';button.setAttribute('role','menuitem');button.onclick=()=>{menu.remove();detach(id)};menu.append(button);document.body.append(menu)
    menu.style.left=Math.min(x,innerWidth-menu.offsetWidth-8)+'px';menu.style.top=Math.min(y,innerHeight-menu.offsetHeight-8)+'px';button.focus()
    const dismiss=event=>{if(!menu.contains(event.target)){menu.remove();document.removeEventListener('pointerdown',dismiss,true)}};document.addEventListener('pointerdown',dismiss,true);menu.onkeydown=event=>{if(event.key==='Escape')menu.remove()}
  }
  const bar=document.getElementById('tab-bar')
  function clearTarget(){
    bar.classList.remove('tab-drop-target')
    bar.querySelector('[data-insert]')?.removeAttribute('data-insert')
  }
  function afterTab(event,tab){
    const rect=tab.getBoundingClientRect()
    return event.clientX>=rect.left+rect.width/2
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
