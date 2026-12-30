// 切り離したタブの初回表示でも、WebView2が設ける通信口を直接使う。
export const nativeHost=window===top&&location.protocol==='http:'&&location.hostname==='127.0.0.1'&&
  location.pathname==='/'&&window.chrome?.webview

// 画面の照合中にページの読み込みが終わっても、最後のページ名を復元する。
let pageTitle=document.title, matching=false
function refreshTitle(){
  if(!matching)document.title=document.body.classList.contains('hide-window-title')?'Potion':pageTitle
}
window.addEventListener('potion-title-privacy',refreshTitle)
export function setPageTitle(value){
  pageTitle=value
  refreshTitle()
}

export async function initWindowBar(api,flushPreferences,report,closeCurrentTab){
  const host=nativeHost
  if(!host&&!matchMedia('(display-mode: standalone)').matches)return
  const bar=document.getElementById('tab-bar'),controls=document.getElementById('window-controls')
  const maximize=document.getElementById('window-maximize')
  const resize=document.createElement('div')
  resize.id='window-resize'
  const send=host?action=>host.postMessage(action):action=>api('window',{action})
  function render({enabled,maximized}){
    controls.hidden=!enabled
    bar.classList.toggle('integrated',enabled)
    controls.classList.toggle('maximized',maximized)
    resize.hidden=!enabled||maximized
    maximize.title=maximized?'元に戻す':'最大化'
    maximize.setAttribute('aria-label',maximize.title)
  }
  let timer,settled,request=0
  function checkFrame(){
    clearTimeout(timer)
    clearTimeout(settled)
    // ボタンの応答後にもEdgeが枠を再描画するため、サイズ変更が落ち着いた時点で再確認する。
    timer=setTimeout(()=>run('state'),100)
    settled=setTimeout(()=>run('state'),400)
  }
  async function run(action){
    const id=++request
    try{
      if(host){send(action);return}
      const result=await send(action)
      if(id===request)render(result)
      if(action==='toggle'||action==='move')checkFrame()
    }catch(error){if(host||action!=='state')report(error)}
  }
  if(host){
    // WebView2の枠はホスト側で管理する。Edge用のタイトル照合や遅延した枠操作は行わない。
    render({enabled:true,maximized:false})
    resize.hidden=true
    host.addEventListener('message',({data})=>{
      if(data?.type==='window'&&typeof data.maximized==='boolean'){
        render({enabled:true,maximized:data.maximized})
      }else if(data?.type==='close-tab')closeCurrentTab()
      else if(data?.type==='search-page')window.dispatchEvent(new Event('potion-search'))
    })
    run('state')
  }else{
    try{
      const {title}=await send('prepare')
      if(!title)return
      matching=true
      document.title=title
      const result=await send('attach')
      if(!result.enabled)return
      render(result)
    }catch{return}
    finally{matching=false;refreshTitle()}
    addEventListener('resize',checkFrame)
    addEventListener('focus',checkFrame)
  }
  document.getElementById('window-minimize').onclick=()=>run('minimize')
  maximize.onclick=()=>run('toggle')
  document.getElementById('window-close').onclick=async()=>{
    // 他の画面や通知領域は残す。未保存の警告と離脱時の下書き保護は通常の×と共通。
    try{await flushPreferences();await send('close')}
    catch(error){report(error);window.close()}
  }
  const space=target=>[bar,controls,document.getElementById('tabs')].includes(target)
  bar.addEventListener('dblclick',event=>{
    if(!controls.hidden&&space(event.target)&&event.button===0)run('toggle')
  })
  // 起動時と設定からの再生時に作られる演出面でも、タブバーと同じ判定で移動する。
  document.addEventListener('pointerdown',event=>{
    if(controls.hidden||event.button!==0)return
    const surface=space(event.target)?bar:event.target.closest?.('#opening')
    if(!surface)return
    const startX=event.clientX,startY=event.clientY
    const stop=next=>{
      if(next?.pointerId!==undefined&&next.pointerId!==event.pointerId)return
      surface.removeEventListener('pointermove',move)
      surface.removeEventListener('pointerup',stop)
      surface.removeEventListener('pointercancel',stop)
      document.removeEventListener('lostpointercapture',stop)
      removeEventListener('blur',stop)
      if(surface.hasPointerCapture(event.pointerId))surface.releasePointerCapture(event.pointerId)
    }
    const move=next=>{
      if(next.pointerId!==event.pointerId)return
      if(!(next.buttons&1)){stop();return}
      if(Math.hypot(next.clientX-startX,next.clientY-startY)<4)return
      stop()
      run('move')
    }
    surface.setPointerCapture(event.pointerId)
    surface.addEventListener('pointermove',move)
    surface.addEventListener('pointerup',stop)
    surface.addEventListener('pointercancel',stop)
    // ボタンを押したまま演出面が消えた場合はdocumentに届く。
    document.addEventListener('lostpointercapture',stop)
    addEventListener('blur',stop)
  })
  // Edgeでは上辺以外は標準枠を使う。枠のないホストだけ側面と下辺も補う。
  const edges=['top-left','top','top-right']
  if(host){
    resize.className='all-edges'
    edges.push('left','right','bottom-left','bottom','bottom-right')
  }
  for(const edge of edges){
    const handle=document.createElement('div')
    handle.dataset.edge=edge
    handle.onpointerdown=event=>{
      if(event.button!==0||resize.hidden)return
      event.preventDefault()
      run(edge)
    }
    resize.append(handle)
  }
  document.body.append(resize)
}
