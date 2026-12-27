import {icon} from './icons.js'
import {ownsDiagram} from './diagram-window.js'
import {copyCode} from './shared.js'
import {showHistory} from './history.js'

// 共有先のファイル名を個人ページや設定のIDとして扱わない。
export const sharedKey=(workspace,id)=>'shared:'+workspace+':'+id

export function setSharedInfo(tab,page) {
  const {role,code,editor}=page
  Object.assign(tab.shared,{role,code,editor})
  tab.revision=page.revision
  tab.metadata=page.metadata||{}
}

export function sharedPageControls({api,active,autosave,navigate,notice,updateState,saved}) {
  const bar=document.getElementById('shared-bar')
  const status=document.createElement('span')
  status.setAttribute('role','status')
  bar.append(icon('person'),status)
  function control(id,label,glyph,run){
    const button=document.createElement('button')
    button.id='shared-'+id
    button.title=label
    button.setAttribute('aria-label',label)
    button.append(icon(glyph))
    button.onclick=run
    bar.append(button)
    return button
  }
  const code=control('code','共有コードをコピー','link',()=>copyCode(active().shared.code))
  const history=control('history','更新履歴','clock',()=>requestHistory())
  const refresh=control('refresh','最新版を表示','redo',()=>request(false))
  const edit=control('edit','編集する','edit',()=>request(true))
  const call=(tab,action)=>api('shared',{action,workspace:tab.shared.workspace,id:tab.shared.id})

  function render(tab){
    const state=tab.shared,viewing=state&&!state.editing
    bar.hidden=!state||!!tab.loading
    document.body.classList.toggle('shared-view',!!viewing)
    const save=document.getElementById('save'),automatic=document.getElementById('auto-save')
    save.disabled=automatic.disabled=!!(tab.temporary||tab.loading||viewing||state?.busy)
    save.hidden=automatic.parentElement.hidden=!!tab.temporary
    if(bar.hidden)return
    const message=state.busy?'処理中…':state.releasing?'編集終了を確認できません':
      state.editing?'編集中':state.editor?'読み取り専用 · '+state.editor+' さんが編集中':'読み取り専用'
    if(status.textContent!==message)status.textContent=message
    status.title=message
    refresh.hidden=state.editing
    edit.hidden=!state.editing&&state.role==='viewer'
    edit.disabled=refresh.disabled=code.disabled=history.disabled=!!state.busy
    const label=state.releasing?'終了を再試行':state.editing?'編集を終了':'編集する'
    if(edit.textContent!==label){
      edit.title=label
      edit.setAttribute('aria-label',label)
      edit.replaceChildren(icon(state.editing?'check':'edit'),label)
    }
  }

  async function finish(tab,discard=false){
    const state=tab.shared
    if(!state.editing)return
    if(ownsDiagram(tab.id))throw Error('図の編集を閉じてから編集を終了してください。')
    Note.setTabsEditable([tab.id],false)
    try{
      if(!discard)await autosave.flush(tab)
      state.releasing=true
      await call(tab,'release')
      Object.assign(state,{editing:false,releasing:false,editor:null})
    }finally{
      // 解放の応答を失ったときは書込みを再開せず、解放だけを再試行する。
      Note.setTabsEditable([tab.id],state.editing&&!state.releasing)
      updateState(tab)
    }
  }

  function requestHistory(){
    const tab=active(),state=tab.shared
    if(state.busy||state.releasing)return
    if(ownsDiagram(tab.id)){notice('図の編集を閉じてから履歴を確認してください。');return}
    navigate(async()=>{
      if(active()!==tab)return
      state.busy=true
      render(tab)
      try{
        await showHistory(tab,api,async version=>{
          if(active()!==tab||!state.editing)throw Error('編集を開始してから復元してください。')
          await autosave.flush(tab)
          const page=await api('shared',{action:'restore-version',workspace:state.workspace,id:state.id,version,revision:tab.revision})
          const previous=tab.revision
          Note.reloadTab(tab.id,page,true)
          setSharedInfo(tab,page)
          saved(tab,page.document,page.revision,previous)
          notice('この版を復元しました。復元前の内容も更新履歴に残っています。')
        })
      }finally{state.busy=false;updateState(tab)}
    })
  }
  function request(editing){
    const tab=active(),state=tab?.shared
    if(!state||state.busy)return
    navigate(async()=>{
      if(tab!==active()||state.busy)return
      state.busy=true
      render(tab)
      try{
        if(state.editing){
          await finish(tab)
        }else{
          // ロック取得後の最新版を使い、閲覧時の古いUndo履歴を持ち込まない。
          try{
            const page=await call(tab,editing?'edit':'read')
            if(tab!==active())throw Error('ページが切り替わったため操作を取り消しました。')
            Note.reloadTab(tab.id,page,editing)
            setSharedInfo(tab,page)
            state.editing=editing
            saved(tab,page.document)
          }catch(error){
            if(editing)await call(tab,'release').catch(()=>{})
            throw error
          }
        }
        if(tab===active())notice('')
      }catch(error){
        if(tab.error)updateState(tab)
        else notice(error.message)
      }finally{state.busy=false;updateState(tab)}
    })
  }
  return {finish,render}
}

// 参照画像の元パスは個人の環境に閉じ、確認した画像の内容だけをコピーする。
export async function publishSnapshot(tab,api,publish){
  if(!tab||tab.shared||tab.external||tab.loading)return
  if(tab.protected&&!confirm('パスワード保護を外したコピーを共有しますか？'))return
  const {document,assets,previews,composing}=Note.duplicateSnapshotFor(tab.id)
  if(composing)throw Error('文字の変換を確定してから共有してください。')
  const references=[]
  function visit(node){
    if(node.type==='image'&&node.attrs.reference)references.push(node)
    for(const child of node.content||[])visit(child)
  }
  visit(document)
  if(references.length&&!confirm('参照画像を埋め込んで共有しますか？ 元のファイルパスは共有しません。'))return
  for(const node of references){
    const uri=previews[node.attrs.src]
    if(!uri)throw Error('参照画像を読み込めません。画像を確認してから共有してください。')
    const {key}=await api('image',{uri})
    assets[key]=uri
    node.attrs={...node.attrs,src:key,reference:''}
  }
  await publish(document,assets)
}
