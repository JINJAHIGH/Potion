// 表示先を切り替えても編集モデル・履歴・未反映の入力は親画面で一つだけ保持する。
let session=null
export function diagramPending(){
  return !!session&&(session.dialog.dataset.dirty==='true'||session.dialog.dataset.exporting==='true')
}
export function ownsDiagram(id){return !!session&&session.owner===id}
export function focusDiagram(){
  if(!session)return false
  session.dialog.ownerDocument.defaultView?.focus()
  return true
}

export function diagramWindow(dialog,owner,button,status,onMove){
  let child=null,opening=false,disposed=false
  session={dialog,owner}
  const mirrorTheme=()=>{
    if(!child||child.closed)return
    for(const name of ['dark','no-motion'])child.document.body.classList.toggle(name,document.body.classList.contains(name))
  }
  const appearance=new MutationObserver(mirrorTheme)
  function relocate(target){
    // close() は最終確定時だけ。別文書のトップレイヤーへ移す前にモーダル状態を解除する。
    dialog.ownerDocument.activeElement?.blur()
    const scroll=[...dialog.querySelectorAll('*')].filter(el=>el.scrollTop||el.scrollLeft).map(el=>[el,el.scrollLeft,el.scrollTop])
    dialog.remove()
    dialog.removeAttribute('open')
    target.body.append(dialog)
    button.textContent=child?'元の画面に戻す':'別ウィンドウで開く'
    button.title=child?'元のウィンドウで編集を続ける':'図の編集画面だけを別ウィンドウに表示'
    dialog.showModal()
    button.focus({preventScroll:true})
    for(const [el,x,y] of scroll)el.scrollTo(x,y)
    onMove()
  }
  function restore(){
    if(!child||disposed)return
    const previous=child
    child=null
    appearance.disconnect()
    previous.removeEventListener('pagehide',restore)
    relocate(document)
    if(!previous.closed)previous.close()
  }
  async function open(){
    if(opening||disposed)return
    if(child){restore();return}
    opening=true
    let win
    try{
      const width=Math.min(1130,screen.availWidth),height=Math.min(760,screen.availHeight)
      if(window.documentPictureInPicture?.requestWindow){
        try{win=await window.documentPictureInPicture.requestWindow({width,height})}catch{/* 非対応時は通常の子画面を試す */}
      }
      if(!win)win=window.open('','_blank','popup,width='+width+',height='+height)
      if(!win||win.closed)throw Error()
      if(disposed){win.close();return}
      const doc=win.document
      doc.title='Mermaidのビジュアル編集 — Potion'
      doc.documentElement.lang='ja'
      doc.body.classList.add('diagram-window')
      // 同梱スタイルのみ引き継ぐ。親のURLや認可情報、ページ本文は渡さない。
      for(const link of document.querySelectorAll('link[rel="stylesheet"],link[rel="icon"]')){
        const copy=doc.createElement('link')
        copy.rel=link.rel;copy.href=link.href
        doc.head.append(copy)
      }
      child=win
      mirrorTheme()
      appearance.observe(document.body,{attributes:true,attributeFilter:['class']})
      child.addEventListener('pagehide',restore,{once:true})
      relocate(doc)
    }catch{
      if(child)restore()
      else if(win&&!win.closed)win.close()
      status.textContent='別ウィンドウを開けませんでした。この画面で編集を続けられます。'
    }finally{opening=false}
  }
  function dispose(){
    disposed=true
    session=null
    appearance.disconnect()
    window.removeEventListener('pagehide',dispose)
    if(child){
      child.removeEventListener('pagehide',restore)
      if(!child.closed)child.close()
      child=null
    }
  }
  button.onclick=open
  window.addEventListener('pagehide',dispose,{once:true})
  return dispose
}
