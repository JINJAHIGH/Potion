export const el=(tag,text='')=>{const node=document.createElement(tag);node.textContent=text;return node}
export const roleLabels={owner:'管理者',editor:'編集者',viewer:'閲覧者',remove:'アクセス停止',inherit:'個別の設定を解除'}

export function formDialog(title,hint,submitLabel){
  const dialog=el('dialog'),form=el('form'),status=el('div'),footer=el('footer')
  dialog.className='settings-dialog shared-dialog'
  dialog.setAttribute('aria-label',title)
  form.append(el('h2',title))
  if(hint)form.append(el('p',hint))
  status.setAttribute('role','status')
  const cancel=el('button',submitLabel?'キャンセル':'閉じる'),submit=el('button',submitLabel)
  cancel.type='button';cancel.onclick=()=>dialog.close();submit.type='submit'
  footer.append(cancel)
  if(submitLabel)footer.append(submit)
  dialog.oncontextmenu=event=>event.stopPropagation()
  dialog.onkeydown=event=>event.stopPropagation()
  dialog.oncancel=event=>{if(cancel.disabled)event.preventDefault()}
  dialog.onclose=()=>dialog.remove()
  function field(name,text,options){
    const label=el('label',text),input=el(options?'select':'input')
    input.name=name;input.required=true;input.autocomplete='off'
    if(options)for(const [value,caption] of options)input.add(new Option(caption,value))
    label.append(input);form.append(label)
    return input
  }
  function show(save){
    form.append(status,footer);dialog.append(form)
    form.onsubmit=async event=>{
      event.preventDefault()
      if(!save||submit.disabled)return
      const controls=[...form.elements].filter(control=>!control.disabled)
      for(const control of controls)control.disabled=true
      status.textContent='処理中…'
      try{await save();dialog.close()}
      catch(error){status.textContent=error.message;for(const control of controls)control.disabled=false}
    }
    document.body.append(dialog);dialog.showModal()
  }
  return {field,form,submit,status,show}
}

export function manageMembers(tree,node,update){
  const hint=node?'個別の設定がない人は上位の権限を引き継ぎます。上位でアクセスを停止した場合は、そちらが優先されます。':
    '個別に設定した人を表示しています。ほかの人には「参加範囲」の設定が適用されます。'
  const dialog=formDialog(node?'アクセス権を変更':'メンバー管理', (node||tree).name+'　'+hint,'保存')
  const list=el('div');list.className='shared-members'
  const entries=(node||tree).members
  if(entries.length)dialog.form.append(list)
  const login=dialog.field('login','Windows ログインID')
  login.maxLength=160
  const roles=['viewer','editor','remove','inherit'].map(key=>[key,roleLabels[key]])
  const role=dialog.field('role','権限',roles)
  for(const member of entries){
    const row=el(member.role==='owner'?'div':'button')
    row.append(el('span',member.login),el('small',roleLabels[member.role]))
    if(member.role!=='owner'){
      row.type='button'
      row.onclick=()=>{login.value=member.login;role.value=member.role;role.focus()}
    }
    list.append(row)
  }
  dialog.show(()=>{
    if(!login.value.trim())throw Error('Windows ログインIDを入力してください。')
    return update('member',{workspace:tree.id,id:node?.id,login:login.value.trim(),role:role.value})
  })
}

export function manageAccess(tree,update){
  const dialog=formDialog('参加範囲',tree.name+' に参加できる人を設定します。個別の権限と、NAS側のアクセス許可は変わりません。','保存')
  const role=dialog.field('role','個別に登録していない人',[
    ['viewer','共有コードで閲覧を許可する'],['remove','参加を許可しない']
  ])
  role.value=tree.defaultRole
  dialog.show(()=>update('access',{workspace:tree.id,role:role.value}))
}

export function trashPage(tree,node,update){
  const suffix=node.kind==='folder'?'と配下のページ、フォルダをまとめて':'を'
  const dialog=formDialog('ゴミ箱へ移動','「'+node.name+'」'+suffix+'共有一覧から外します。ワークスペースのゴミ箱から復元できます。','ゴミ箱へ移動')
  dialog.submit.className='shared-danger'
  dialog.show(()=>update('delete',{workspace:tree.id,id:node.id,revision:node.revision,structure:tree.structure}))
}

export function restoreTrash(tree,update){
  if(!tree.trash.length){
    formDialog('ゴミ箱',tree.name+' のゴミ箱は空です。').show()
    return
  }
  const dialog=formDialog('ゴミ箱',tree.name+' で復元する項目を選択してください。','復元')
  const items=tree.trash.map(entry=>{
    const kind=entry.kind==='folder'?'フォルダ':'ページ'
    const date=new Date(entry.deletedAt).toLocaleString('ja-JP')
    return [entry.id,entry.name+'　'+kind+'　'+date]
  })
  const choice=dialog.field('id','削除したページとフォルダ',items)
  dialog.show(()=>update('restore-trash',{workspace:tree.id,id:choice.value}))
}
