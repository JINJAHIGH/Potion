import {el,formDialog} from './shared-dialogs.js'
import {icon} from './icons.js'

function builtins(){
  const today=new Date().toLocaleDateString('ja-JP')
  const text=(type,value)=>({type,content:[{type:'text',text:value}]})
  const paragraph=value=>text('paragraph',value)
  const heading=value=>({...text('heading',value),attrs:{level:2}})
  const tasks=(...labels)=>({type:'taskList',content:labels.map(label=>
    ({type:'taskItem',attrs:{checked:false},content:[paragraph(label)]}))})
  const page=(name,glyph,...blocks)=>({name,glyph,snapshot:{
    document:{type:'doc',attrs:{icon:glyph},content:[text('pageTitle',name),...blocks]},assets:{}
  }})
  const marked=(value,...marks)=>({type:'paragraph',content:[{type:'text',text:value,marks:marks.map(type=>({type}))}]})
  const callout=(icon,...content)=>({type:'callout',attrs:{icon,ink:'purple',tone:'default'},content})
  const column=(weight,...content)=>({type:'column',attrs:{weight},content})
  const columns=(...content)=>({type:'columns',content})
  const hub=page('チームポータル','🗂️',
    {type:'callout',attrs:{icon:'📢',tone:'red'},content:[marked('お知らせをここに記入してください。','underline')]},
    columns(
      column(375,
        callout('ⓘ',marked('基本情報','bold'),paragraph('連絡先'),marked('担当窓口','code'),paragraph('更新日'),marked(today,'code')),
        callout('↗',marked('関連資料','bold'),{type:'bulletList',content:['手順書','よくある質問'].map(label=>({type:'listItem',content:[marked(label,'bold')]}))})),
      column(1625,
        callout('⚑',marked('今週の予定','bold','underline'),tasks('予定を共有する','進捗を確認する')),
        callout('◎',marked('担当別メモ','bold','underline'),
          columns(...['企画','制作','運用'].map(title=>column(1000,marked(title,'bold'),paragraph('メモ'))))),
        callout('✦',marked('作業記録','bold','underline'),
          callout('',columns(column(750,paragraph('日付')),column(667,paragraph('担当')),column(583,paragraph('状況')))),
          paragraph('ここに記録を追記します。')))),
    {type:'details',attrs:{open:false,ink:'brown'},content:[
      text('detailsSummary','過去のお知らせ'),{type:'detailsContent',content:[paragraph('日付と内容を記入してください。')]}]})
  hub.snapshot.document.attrs.wide=true
  return [
    page('議事録','📝',paragraph('日時　'+today),paragraph('出席者　'),
      heading('議題'),paragraph('話し合うこと'),heading('決定事項'),paragraph('決まったこと'),
      heading('次のアクション'),tasks('担当者と期限を決める','議事録を共有する')),
    page('タスク管理','✅',heading('今日やること'),tasks('最優先のタスク','次のタスク'),
      heading('確認待ち'),tasks('確認する相手と期限'),heading('メモ'),{type:'paragraph'}),
    page('日報','📒',paragraph(today),heading('今日の成果'),paragraph('完了したこと'),
      heading('課題・相談'),paragraph('困っていること'),heading('明日の予定'),tasks('最初に取り組むこと')),
    page('プロジェクト計画','📌',heading('目的'),paragraph('達成したいこと'),
      heading('体制と期限'),paragraph('担当者　'),paragraph('完了予定日　'),
      heading('マイルストーン'),tasks('要件を確認する','初稿を共有する','最終確認を行う')),
    hub
  ]
}

// 保管庫の文字列はHTMLに展開しない。大きな画像や図はプレビューで再処理しない。
function renderPreview(panel,doc){
  const lines=[]
  function visit(node,prefix=''){
    if(lines.length>=40)return
    if(node.type==='image'){lines.push(el('p','▧　'+(node.attrs.alt||'画像')));return}
    if(node.type==='horizontalRule'){lines.push(el('hr'));return}
    if(['pageTitle','heading','paragraph','codeBlock','rawBlock','detailsSummary'].includes(node.type)){
      const body=(node.content||[]).map(child=>child.text||' ').join('').slice(0,180)
      const label=node.type==='pageTitle'?(doc.attrs?.icon||'')+' ':prefix
      lines.push(el(node.type==='pageTitle'?'h3':node.type==='heading'?'h4':'p',label+body))
      return
    }
    if(node.type==='taskItem')prefix=node.attrs?.checked?'☑　':'☐　'
    if(node.type==='listItem')prefix='•　'
    for(const child of node.content||[])visit(child,prefix)
  }
  visit(doc)
  panel.replaceChildren(...lines)
  panel.scrollTop=0
}

function editName(title,description,value,submit,save){
  const dialog=formDialog(title,description,submit)
  const name=dialog.field('name','テンプレート名')
  name.maxLength=80
  name.value=value.slice(0,80)
  dialog.show(()=>{
    if(!name.value.trim())throw Error('テンプレート名を入力してください。')
    return save(name.value.trim())
  })
  name.select()
}

export function showTemplates({api,source,create,notice}){
  const request=(action,body)=>api('templates',{action,...body})
  if(source){
    editName('テンプレートとして保存','現在のページを保存し、個人のテンプレートに複製します。元のページを変更してもテンプレートには反映されません。',
      source.title,'保存',async name=>{
        const revision=await source.flush()
        await request('save',{page:source.id,revision,name})
        notice('「'+name+'」をテンプレートに保存しました。')
      })
    return
  }
  const dialog=formDialog('ページテンプレート','','このテンプレートで作成')
  const body=el('div'),options=el('div'),mine=el('div'),detail=el('div'),preview=el('div')
  const toolbar=el('div'),manage=el('div'),status=el('p')
  body.className='template-browser'
  options.className='template-options'
  detail.className='template-detail'
  preview.className='template-preview'
  preview.setAttribute('aria-label','ページのプレビュー')
  preview.tabIndex=0
  toolbar.className='template-toolbar'
  status.setAttribute('role','status')
  options.append(el('h3','標準'))
  toolbar.append(el('span','プレビュー'),manage)
  detail.append(toolbar,preview)
  body.append(options,detail)
  dialog.form.append(body)
  let selected,snapshot,revision,items=[]

  function action(label,handler){
    const button=el('button',label)
    button.type='button'
    button.onclick=handler
    return button
  }
  const rename=action('名前を変更',()=>{
    const item=selected
    editName('テンプレート名を変更','作成済みのページのタイトルは変わりません。',item.name,'変更',async name=>{
      const result=await request('rename',{id:item.id,revision,name})
      revision=result.revision
      item.name=name
      item.button.lastChild.textContent=name
      item.button.title=name
    })
  })
  const remove=action('削除',()=>{
    const item=selected
    const check=formDialog('テンプレートを削除','「'+item.name+'」を削除します。作成済みのページは残ります。','削除')
    check.submit.className='shared-danger'
    check.show(async()=>{
      const result=await request('delete',{id:item.id,revision})
      revision=result.revision
      items=items.filter(t=>t!==item)
      item.button.remove()
      if(!items.length)showEmpty()
      select(items[0]||defaults[0])
    })
  })
  manage.append(rename,remove)
  function option(parent,item){
    item.button=action('',()=>select(item))
    item.button.title=item.name
    item.button.setAttribute('aria-pressed','false')
    const symbol=item.glyph?el('span',item.glyph):icon('file')
    symbol.setAttribute('aria-hidden','true')
    item.button.append(symbol,el('span',item.name))
    parent.append(item.button)
  }
  async function select(item){
    selected?.button.setAttribute('aria-pressed','false')
    selected=item
    item.button.setAttribute('aria-pressed','true')
    dialog.status.textContent=''
    dialog.submit.disabled=true
    manage.hidden=true
    snapshot=null
    preview.textContent='読み込み中…'
    try{
      const data=item.snapshot||await request('read',{id:item.id,revision})
      if(selected!==item)return
      window.noteEditor.schema.nodeFromJSON(data.document).check()
      renderPreview(preview,data.document)
      snapshot=data
      manage.hidden=!item.id
      dialog.submit.disabled=false
    }catch(error){
      if(selected===item)preview.textContent=error.message
    }
  }
  function showEmpty(){
    status.textContent='ページ右上の「…」から、よく使うページをテンプレートとして保存できます。'
  }
  const defaults=builtins()
  for(const item of defaults)option(options,item)
  options.append(el('h3','マイテンプレート'),mine,status)
  dialog.show(()=>create(snapshot))
  dialog.form.closest('dialog').classList.add('template-dialog')
  select(defaults[0])
  status.textContent='読み込み中…'
  request('list').then(result=>{
    revision=result.revision
    items=result.items
    status.textContent=''
    if(!items.length)showEmpty()
    for(const item of items)option(mine,item)
  }).catch(error=>{status.textContent=error.message})
}
