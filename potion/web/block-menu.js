import {backgrounds,pickColor} from './colors.js'
import {toneNames} from './blocks.js'
import {icon} from './icons.js'
import {v17 as closeHistory,v16 as TextSelection} from './vendor.js'

const types=[
  ['text','テキスト','font'],['h1','見出し1','heading'],['h2','見出し2','heading'],['h3','見出し3','heading'],
  ['quote','引用','quote'],['code','コード','code'],['bullet','箇条書きリスト','list'],
  ['number','番号付きリスト','ordered'],['task','ToDoリスト','checklist'],['toggle','トグルリスト','right'],
  ['callout','コールアウト','bulb'],...[1,2,3].map(n=>['toggle'+n,'トグル見出し'+n,'right']),
]
const listTypes={bullet:'bulletList',number:'orderedList',task:'taskList'}
const names={callout:'callout',paragraph:'text',blockquote:'quote',codeBlock:'code',details:'toggle',
  bulletList:'bullet',orderedList:'number',taskList:'task'}
const titles={breadcrumb:'パンくずリスト',bookmark:'Webブックマーク',equation:'数式ブロック',attachment:'ファイル添付',pdf:'PDF埋め込み',image:'画像',table:'テーブル',tableOfContents:'目次',horizontalRule:'区切り線',rawBlock:'原文'}
const paragraph=content=>({type:'paragraph',content})
const listItem=node=>['listItem','taskItem'].includes(node.type.name)


// リストの途中であれば、選んだ項目の前後を元のリストとして残す。
function rangeFor(state,{node,pos},replacement){
  const $pos=state.doc.resolve(pos)
  if(!listItem(node))return {from:pos,to:pos+node.nodeSize,content:replacement}
  const parent=$pos.parent,index=$pos.index()
  const content=[]
  if(index)content.push(parent.copy(parent.content.cut(0,$pos.parentOffset)))
  content.push(...replacement)
  if(index+1<parent.childCount){
    const attrs={...parent.attrs}
    if(parent.type.name==='orderedList')attrs.start+=index+1
    content.push(parent.type.create(attrs,parent.content.cut($pos.parentOffset+node.nodeSize)))
  }
  return {from:$pos.before(),to:$pos.after(),content}
}
function replace(state,{from,to,content}){
  const start=state.doc.resolve(from),end=state.doc.resolve(to)
  if(!content.length&&!start.parent.canReplace(start.index(),end.index()))content=[state.schema.nodes.paragraph.create()]
  const tr=state.tr.replaceWith(from,to,content)
  tr.doc.check()
  return tr
}
function remove(state,block){
  const {pos,node}=block,$pos=state.doc.resolve(pos)
  if(listItem(node)&&$pos.parent.childCount===1)return replace(state,rangeFor(state,block,[]))
  return replace(state,{from:pos,to:pos+node.nodeSize,content:[]})
}
function asBlock(state,block){
  const {pos,node}=block
  if(!listItem(node))return node
  const parent=state.doc.resolve(pos).parent
  return parent.type.create(parent.attrs,[node])
}
function canConvert(node){
  const type=node.type.name
  return ['blockquote','callout'].includes(type)?['paragraph','heading'].includes(node.firstChild.type.name):
    listItem(node)||['paragraph','heading','codeBlock','details'].includes(type)
}
function convertedNodes(schema,node,kind){
  const type=node.type.name
  let [first,...rest]=listItem(node)||type==='callout'||type==='blockquote'||type==='details'?node.toJSON().content:[node.toJSON()]
  if(type==='details'){
    rest=rest[0]?.content||[]
    if(rest.length===1&&rest[0].type==='paragraph'&&!rest[0].content)rest=[]
  }
  let inline=first.content||[]
  if(type==='codeBlock')inline=node.textContent.split('\n').flatMap((text,i)=>[
    ...(i?[{type:'hardBreak'}]:[]),...(text?[{type:'text',text}]:[])])
  let result=[paragraph(inline),...rest]
  if(kind.startsWith('h'))result[0]={type:'heading',attrs:{level:Number(kind[1])},content:inline}
  if(kind==='quote'||kind==='callout')result=[{type:kind==='quote'?'blockquote':'callout',content:result}]
  if(kind==='code'){
    const text=inline.map(n=>n.type==='hardBreak'?'\n':n.text).join('')
    result[0]={type:'codeBlock',attrs:{language:'text'},content:text?[{type:'text',text}]:[]}
  }
  if(listTypes[kind])result=[{type:listTypes[kind],content:[{type:kind==='task'?'taskItem':'listItem',content:result}]}]
  if(kind.startsWith('toggle'))result=[{type:'details',attrs:{...(type==='details'?node.attrs:{}),open:true},content:[
    {type:'detailsSummary',attrs:{level:Number(kind.slice(6))||null},content:inline},{type:'detailsContent',content:rest.length?rest:[paragraph([])]}]}]
  return result.map(value=>schema.nodeFromJSON(value))
}
// 異なる種類が混じっても、連続する項目は一つのリストにまとめる。
function convertSelection(schema,rows,kind){
  const list=schema.nodes[listTypes[kind]],blocks=[]
  let items=[]
  function flush(){
    if(items.length)blocks.push(list.createChecked(null,items))
    items=[]
  }
  for(const {node,list:original} of rows){
    if(!canConvert(node)){flush();blocks.push(node);continue}
    if(list){
      items.push(original?.type===list?node:convertedNodes(schema,node,kind)[0].firstChild)
    }else if(!original&&(node.type.name==='details'&&node.firstChild.attrs.level?'toggle'+node.firstChild.attrs.level:node.type.name==='heading'?'h'+node.attrs.level:names[node.type.name])===kind){
      blocks.push(node)
    }else blocks.push(...convertedNodes(schema,node,kind))
  }
  flush()
  return blocks
}
function convert(state,block,kind){
  const nodes=convertedNodes(state.schema,block.node,kind)
  const range=rangeFor(state,block,nodes)
  const tr=replace(state,range)
  const start=range.from+(range.content[0]===nodes[0]?0:range.content[0].nodeSize)
  return tr.setSelection(TextSelection.near(tr.doc.resolve(start+1)))
}
function colorBlock(state,{node,pos},mark,color){
  const type=state.schema.marks[mark],end=pos+node.nodeSize
  const tr=state.tr.removeMark(pos,end,type)
  if(color)tr.addMark(pos,end,type.create({color}))
  return tr
}

function actionsFor(editor,block,{colors,close,extra,add,valid,batch,copyOne}){
  const {node,pos}=block, name=node.type.name, $pos=editor.state.doc.resolve(pos)
  const current=name==='details'&&node.firstChild.attrs.level?'toggle'+node.firstChild.attrs.level:name==='heading'?'h'+node.attrs.level:names[listItem(node)?$pos.parent.type.name:name]
  const title=batch?batch.count+'ブロックを選択中':types.find(([id])=>id===current)?.[1]||titles[name]||'ブロック'
  const pinned=name==='tableOfContents'
  function apply(make){
    if(!valid())return
    const tr=make(editor.state)
    close()
    if(tr.docChanged){
      tr.doc.check()
      editor.view.dispatch(closeHistory(tr))
    }
    editor.view.focus()
  }
  function shift(direction){
    apply(state=>{
      const adjacent=$pos.parent.child($pos.index()+direction)
      const from=direction<0?pos-adjacent.nodeSize:pos
      return replace(state,{from,to:from+node.nodeSize+adjacent.nodeSize,content:direction<0?[node,adjacent]:[adjacent,node]})
    })
  }
  const actions=[]
  function runBatch(run){close();editor.view.focus();return run()}
  const eligible=batch?batch.rows.filter(row=>canConvert(row.node)).length:canConvert(node)
  if(eligible){
    // 同じリスト内の一部を同じ形式にし直しても、前後の番号を分断しない。
    const sameList=batch?.rows[0].list&&batch.rows.every(row=>row.list===batch.rows[0].list)
    const active=batch?(sameList?names[batch.rows[0].list.type.name]:null):current
    const choices=types.map(([kind,label,symbol],i)=>({label,symbol,group:i<6?'基本ブロック':i<10?'リスト形式':'強調と見出し',
      checked:kind===active,run:()=>{
        if(kind===active)return close()
        if(batch)return runBatch(()=>batch.replace(convertSelection(editor.schema,batch.rows,kind)))
        apply(state=>convert(state,block,kind))
      }}))
    const description=batch&&eligible<batch.count?eligible+'件を変換し、ほかはそのまま残します':''
    actions.push({label:'ブロックタイプの変換',symbol:'layout',choices,description})
  }
  const container=name==='callout'||name==='details'
  if(batch||container||(!pinned&&node.textContent&&name!=='codeBlock'&&name!=='rawBlock')){
    const choices=['textColor','highlight'].flatMap((mark,i)=>{
      const group=i?'背景色':'文字色',key=i?'tone':'ink'
      const change=(color,value)=>!batch&&container
        ?apply(state=>state.tr.setNodeMarkup(pos,undefined,{...node.attrs,[key]:value}))
        :batch?runBatch(()=>batch.color(mark,color)):apply(state=>colorBlock(state,block,mark,color))
      const items=colors.map(([label,hex],index)=>{
        const color=i?backgrounds[index]:hex
        return {label:i?(index?label+'の背景':'背景なし'):label,symbol:'font',color,background:i,
          group,checked:!batch&&container&&node.attrs[key]===toneNames[index],
          run:()=>change(color,toneNames[index])}
      })
      items.push({label:group+'を指定',symbol:'edit',group,run:()=>{
        const initial=container?node.attrs[key]:editor.getAttributes(mark).color
        close()
        pickColor(group+'を指定',initial,color=>change(color,color))
      }})
      return items
    })
    actions.push({label:'カラー',symbol:'highlight',choices})
  }
  if(batch){
    actions.push({label:'コピー',symbol:'copy',shortcut:'Ctrl+C',divider:true,run:()=>runBatch(()=>batch.copy())},
      {label:'切り取り',symbol:'cut',shortcut:'Ctrl+X',run:()=>runBatch(()=>batch.copy(true))})
    if(batch.canPaste)actions.push({label:'コピーしたブロックを下に貼り付け',symbol:'paste',run:()=>runBatch(batch.paste)})
  }
  if(!batch&&!pinned)actions.push({label:extra.some(item=>item.label==='コピー')?'ブロックをコピー':'コピー',symbol:'copy',divider:true,
    run:()=>runBatch(()=>copyOne(asBlock(editor.state,block)))})
  if(!pinned){
    actions.push({label:'複製',symbol:'copy',shortcut:'Ctrl+D',divider:true,
      run:()=>batch?runBatch(()=>batch.change('duplicate')):apply(state=>state.tr.insert(pos+node.nodeSize,node))})
    actions.push({label:'別ページへ移動',symbol:'enter',choices:()=>window.Note.blockTargets().map(({id,label,path})=>({
      label,description:path,symbol:'file',run:async()=>{
        if(!valid())return
        const source=editor.state.doc
        const value=batch?batch.blocks():[asBlock(editor.state,block)]
        close()
        await window.Note.moveToPage(id,value,()=>{
          if(editor.state.doc!==source||!editor.isEditable||editor!==window.noteEditor)
            throw Error('移動先には保存しました。元のページが変わったためブロックは残しました。')
          if(batch)batch.removeAfterSave()
          else editor.view.dispatch(closeHistory(remove(editor.state,block)))
        })
      }
    })),search:'移動先を検索…'})
  }
  actions.push({label:'削除',symbol:'trash',shortcut:'Del',danger:true,run:()=>batch?runBatch(()=>batch.change('delete')):apply(state=>remove(state,block))})
  if(batch){
    for(const [action,label,symbol,allowed] of [['up','上へ移動','up',batch.canUp],['down','下へ移動','arrowDown',batch.canDown]]){
      if(allowed)actions.push({label,symbol,divider:actions.at(-1).danger,run:()=>runBatch(()=>batch.change(action))})
    }
    return {title,actions}
  }
  if(!pinned){
    const neighbor=direction=>$pos.parent.maybeChild($pos.index()+direction)
    for(const [direction,label,symbol] of [[-1,'上へ移動','up'],[1,'下へ移動','arrowDown']]){
      const adjacent=neighbor(direction)
      if(adjacent&&!['pageTitle','tableOfContents'].includes(adjacent.type.name))
        actions.push({label,symbol,divider:actions.at(-1).danger,run:()=>shift(direction)})
    }
    if(!listItem(node))actions.push({label:'下にブロックを追加',symbol:'plus',run:()=>{close();add()}})
  }
  if(extra.length)actions.push({...extra[0],divider:true},...extra.slice(1))
  return {title,actions}
}

const element=(tag,cls,text)=>{
  const el=document.createElement(tag)
  el.className=cls
  if(text)el.textContent=text
  return el
}
function place(panel,x,y){
  panel.hidden=false
  panel.style.left=Math.max(8,Math.min(x,innerWidth-panel.offsetWidth-8))+'px'
  panel.style.top=Math.max(8,Math.min(y,innerHeight-panel.offsetHeight-8))+'px'
}
export function openBlockMenu(editor,block,{menu,close,notify,add,colors,extra=[],point,batch,copyOne}){
  const before=editor.state.doc
  const valid=()=>{
    if(editor===window.noteEditor&&editor.isEditable&&editor.state.doc===before&&!editor.view.composing)return true
    close();notify('本文が変わりました。対象のブロックを選び直してください。')
    return false
  }
  const {title,actions}=actionsFor(editor,block,{colors,close,extra,add,valid,batch,copyOne})
  const target=block.dom.getBoundingClientRect()
  const highlight=element('div','block-target')
  const bounds=document.getElementById('scroll').getBoundingClientRect()
  const top=Math.max(bounds.top,target.top-3),bottom=Math.min(bounds.bottom,target.bottom+3)
  Object.assign(highlight.style,{top:top+'px',left:target.left-5+'px',width:target.width+10+'px',height:Math.max(0,bottom-top)+'px'})
  const sub=element('div','popover block-panel')
  sub.id='block-submenu';sub.hidden=true
  if(!batch)document.body.append(highlight)
  document.body.append(sub)
  menu.classList.add('block-panel')
  menu.setAttribute('role','menu');menu.setAttribute('aria-label','ブロックの操作')
  menu.replaceChildren()
  let owner,ownerScroll,timer,focusPanel=menu
  function leave(){
    clearTimeout(timer)
    owner?.setAttribute('aria-expanded','false');owner=null
    sub.hidden=true;sub.replaceChildren()
    focusPanel=menu
  }
  function mark(row){
    const panel=row.closest('.block-panel')
    panel.querySelector('.active')?.classList.remove('active')
    row.classList.add('active')
    focusPanel=panel
  }
  function expand(row,action,keyboard){
    clearTimeout(timer)
    if(row!==owner){
      leave()
      ownerScroll=menu.scrollTop;owner=row;owner.setAttribute('aria-expanded','true')
      sub.setAttribute('role','menu');sub.setAttribute('aria-label',action.label)
      const options=typeof action.choices==='function'?action.choices():action.choices
      render(sub,options,action.search,action.label)
      const r=row.getBoundingClientRect(),m=menu.getBoundingClientRect()
      sub.hidden=false
      const x=m.right+sub.offsetWidth+12<=innerWidth?m.right+3:m.left-sub.offsetWidth-3
      place(sub,x<8?m.left:x,r.top-6)
    }
    if(keyboard){
      focusPanel=sub
      const first=sub.querySelector('.menu-item')
      if(first)mark(first)
      const entry=sub.querySelector('input')||first
      entry?.focus({preventScroll:true})
    }
  }
  function render(panel,items,placeholder,heading){
    panel.replaceChildren()
    const search=element('input','menu-input')
    search.autocomplete='off'
    search.placeholder=placeholder||'';search.setAttribute('aria-label',placeholder||'')
    if(placeholder)panel.append(search)
    const list=element('div','block-list')
    panel.append(list)
    const draw=()=>{
      if(panel===menu)leave()
      list.replaceChildren()
      const query=search.value.trim().toLowerCase()
      let group
      if(panel===menu)list.append(element('div','menu-heading',title+' · ブロックの操作'))
      else if(placeholder)list.append(element('div','menu-heading',heading))
      const visible=items.filter(item=>(item.label+' '+(item.description||'')).toLowerCase().includes(query))
      if(panel===menu&&query){
        for(const item of items)if(item.choices&&!item.search){
          visible.push(...item.choices.filter(choice=>(choice.label+' '+choice.group).toLowerCase().includes(query)))
        }
      }
      for(const item of visible){
        if(item.group&&item.group!==group)list.append(element('div','menu-heading',item.group))
        group=item.group
        if(item.divider&&!query&&list.querySelector('button'))list.append(element('hr',''))
        const row=element('button','menu-item compact')
        row.type='button';row.setAttribute('role','menuitem')
        if(item.danger)row.classList.add('danger')
        const glyph=element('span','menu-icon')
        glyph.append(icon(item.symbol||'file'))
        if(item.background&&item.color){glyph.classList.add('swatch');glyph.style.backgroundColor=item.color}
        else if(item.color)glyph.style.color=item.color
        const label=element('span','block-label')
        label.append(element('strong','',item.label))
        if(item.description)label.append(element('small','',item.description))
        row.append(glyph,label)
        const suffix=element('span','menu-shortcut',item.shortcut)
        if(item.choices){
          suffix.append(icon('right'))
          row.setAttribute('aria-haspopup','menu');row.setAttribute('aria-expanded','false')
        }else if(item.checked)suffix.append(icon('check'))
        row.append(suffix)
        row.onmouseenter=()=>{
          clearTimeout(timer)
          mark(row)
          if(panel!==menu)return
          timer=setTimeout(()=>item.choices?expand(row,item,false):leave(),150)
        }
        row.onmousedown=e=>e.preventDefault()
        row.onclick=async()=>{
          if(!valid())return
          if(item.choices){expand(row,item,true);return}
          try{await item.run()}catch(error){close();notify(error instanceof RangeError?'この位置では操作できません。':error.message)}
        }
        list.append(row)
      }
      if(!visible.length)list.append(element('div','block-empty',items.length?'一致する項目がありません':'移動できる保存済みのページがありません'))
      if(query&&visible.length)mark(list.querySelector('button'))
      panel.scrollTop=0
    }
    search.oninput=()=>{
      draw()
      place(panel,panel.offsetLeft,panel.offsetTop)
    }
    search.onfocus=()=>{focusPanel=panel}
    draw()
  }
  render(menu,actions,'アクションを検索…')
  menu.hidden=false
  const left=target.left-menu.offsetWidth-32
  place(menu,left>=8?left:(point?.x??target.left),left>=8?target.top-80:(point?.y??target.top-70))
  menu.querySelector('input').focus({preventScroll:true})
  function keydown(event){
    const key=event.key
    if(event.isComposing||event.keyCode===229)return
    if(batch&&(event.ctrlKey||event.metaKey)&&!event.target.value&&['c','x'].includes(key.toLowerCase())){
      event.preventDefault()
      close();editor.view.focus()
      batch.copy(key.toLowerCase()==='x').catch(error=>notify(error.message))
      return
    }
    if((key==='Escape'||key==='ArrowLeft'&&!event.target.value)&&owner){
      event.preventDefault()
      leave();menu.querySelector('input').focus({preventScroll:true});return
    }
    if(key==='Escape'||key==='Tab'){
      close()
      if(key==='Escape'){event.preventDefault();editor.view.focus()}
      return
    }
    if(!['ArrowDown','ArrowUp','Enter','ArrowRight','Delete'].includes(key)&&!(event.ctrlKey&&key.toLowerCase()==='d'))return
    if(['Delete','ArrowRight'].includes(key)&&event.target.value)return
    event.preventDefault()
    const rows=[...focusPanel.querySelectorAll('button')],i=rows.findIndex(row=>row.classList.contains('active'))
    if(!rows.length)return
    if(key==='Delete'||event.ctrlKey&&key.toLowerCase()==='d'){
      if(focusPanel===menu)rows.find(row=>row.querySelector('.menu-shortcut').textContent===(key==='Delete'?'Del':'Ctrl+D'))?.click()
    }else if(key==='Enter'||key==='ArrowRight'){
      const row=rows[Math.max(0,i)]
      if(key==='Enter'||row.hasAttribute('aria-haspopup'))row.click()
    }else{
      const row=rows[(i<0?(key==='ArrowDown'?0:rows.length-1):i+(key==='ArrowDown'?1:-1)+rows.length)%rows.length]
      if(focusPanel===menu)leave()
      mark(row);row.scrollIntoView({block:'nearest'})
    }
  }
  // 開く前のフォーカス移動で予約されたスクロール通知は無視する。
  const onScroll=()=>{if(owner&&menu.scrollTop!==ownerScroll)leave()}
  menu.addEventListener('scroll',onScroll)
  const cleanup=()=>{
    menu.removeEventListener('scroll',onScroll)
    leave();highlight.remove();sub.remove();menu.classList.remove('block-panel')
    menu.replaceChildren();window.removeEventListener('resize',close)
  }
  window.addEventListener('resize',close)
  return {cleanup,keydown}
}
