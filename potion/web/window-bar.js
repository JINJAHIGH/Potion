// 画面の照合中にページの読み込みが終わっても、最後のページ名を復元する。
let pageTitle=document.title, matching=false
export function setPageTitle(value){
  pageTitle=value
  if(!matching)document.title=value
}

export async function initWindowBar(api,flushPreferences,report){
  if(!matchMedia('(display-mode: standalone)').matches)return
  const bar=document.getElementById('tab-bar'),controls=document.getElementById('window-controls')
  const maximize=document.getElementById('window-maximize')
  const resize=document.createElement('div')
  resize.id='window-resize'
  const send=action=>api('window',{action})
  function render({enabled,maximized}){
    controls.hidden=!enabled
    bar.classList.toggle('integrated',enabled)
    controls.classList.toggle('maximized',maximized)
    resize.hidden=!enabled||maximized
    maximize.title=maximized?'元に戻す':'最大化'
    maximize.setAttribute('aria-label',maximize.title)
  }
  try{
    const {title}=await send('prepare')
    if(!title)return
    matching=true
    document.title=title
    const result=await send('attach')
    if(!result.enabled)return
    render(result)
  }catch{return}
  finally{matching=false;document.title=pageTitle}

  document.body.append(resize)
  const run=action=>send(action).then(render).catch(report)
  document.getElementById('window-minimize').onclick=()=>run('minimize')
  maximize.onclick=()=>run('toggle')
  document.getElementById('window-close').onclick=async()=>{
    // 他の画面や通知領域は残す。未保存の警告と離脱時の下書き保護は通常の×と共通。
    try{await flushPreferences();await send('close')}
    catch(error){report(error);window.close()}
  }
  let timer
  addEventListener('resize',()=>{
    clearTimeout(timer)
    timer=setTimeout(()=>send('state').then(render).catch(()=>{}),100)
  })

  const space=target=>!controls.hidden&&[bar,controls,document.getElementById('tabs')].includes(target)
  bar.addEventListener('dblclick',event=>{
    if(space(event.target)&&event.button===0)run('toggle')
  })
  bar.addEventListener('pointerdown',event=>{
    if(!space(event.target)||event.button!==0)return
    const startX=event.clientX,startY=event.clientY
    const stop=()=>{
      bar.removeEventListener('pointermove',move)
      bar.removeEventListener('lostpointercapture',stop)
      if(bar.hasPointerCapture(event.pointerId))bar.releasePointerCapture(event.pointerId)
    }
    const move=next=>{
      if(next.pointerId!==event.pointerId)return
      if(Math.hypot(next.clientX-startX,next.clientY-startY)<4)return
      stop()
      run('move')
    }
    bar.setPointerCapture(event.pointerId)
    bar.addEventListener('pointermove',move)
    bar.addEventListener('lostpointercapture',stop)
  })
  resize.onpointerdown=event=>{
    if(event.button===0)run(event.clientX<8?'top-left':event.clientX>=innerWidth-8?'top-right':'top')
  }
}
