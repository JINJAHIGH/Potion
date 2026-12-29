import {cellGrid,cellStyle,cellText} from './tables.js'
// コピー専用の変換。埋込み画像の本体や認可情報をクリップボードへ出さない。
const escape=value=>String(value||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const textOf=node=>(node.text||'')+(node.content||[]).map(textOf).join('')
function html(node){
 const a=node.attrs||{},children=node.content||[],body=children.map(html).join('')
 if(node.type==='tableOfContents')return '目次'
 if(node.type==='heading')return `<h${a.level||1} id="${node._anchor||''}">${body}</h${a.level||1}>`
 if(node.type==='text'){let value=escape(node.text);for(const mark of node.marks||[]){const tag={bold:'strong',italic:'em',underline:'u',strike:'del',code:'code'}[mark.type];if(tag)value=`<${tag}>${value}</${tag}>`;else if(mark.type==='link'&&/^(https?:|mailto:)/i.test(mark.attrs?.href||''))value=`<a href="${escape(mark.attrs.href)}">${value}</a>`}return value}
 if(node.type==='callout')return '<aside>'+escape(a.icon)+' '+body+'</aside>'
 if(node.type==='equation')return '<div>$$'+escape(a.formula)+'$$</div>'
 if(node.type==='bookmark')return '<a href="'+escape(a.url)+'">'+escape(a.title||a.url)+'</a>'
 if(node.type==='attachment'||node.type==='pdf')return '<span>'+escape(a.filename)+'</span>'
 if(node.type==='breadcrumb')return '<nav>'+escape(document.getElementById('crumb')?.textContent)+'</nav>'
 if(node.type==='detailsSummary'&&a.level)return '<summary><strong>'+body+'</strong></summary>'
 if(node.type==='image')return a.reference?`<img src="${escape(a.reference)}" alt="${escape(a.alt)}" width="${Number(a.width)||600}" style="display:block;margin-left:${a.align==='left'?'0':'auto'};margin-right:${a.align==='right'?'0':'auto'}">`:`<span>[画像: ${escape(a.alt||'画像')}]</span>`
 if(node.type==='hardBreak')return '<br>'
 if(node.type==='horizontalRule')return '<hr>'
 if(node.type==='codeBlock')return '<pre><code>'+escape(textOf(node))+'</code></pre>'
 if(node.type==='columns')return '<div style="display:flex;gap:24px">'+body+'</div>'
 if(node.type==='column')return '<div style="flex:'+(Number(a.weight)||1000)+';min-width:0">'+body+'</div>'
 if(node.type==='details')return '<details'+(a.open?' open':'')+'>'+body+'</details>'
 if(node.type==='taskItem')return '<li><input type="checkbox" disabled'+(a.checked?' checked':'')+'>'+body+'</li>'
 if(node.type==='tableRow'&&a.height)return `<tr style="height:${Number(a.height)}px">${body}</tr>`
 if(['tableCell','tableHeader'].includes(node.type)){
   const tag=node.type==='tableHeader'?'th':'td'
   const width=Array.isArray(a.colwidth)&&a.colwidth.every(v=>v>0)?a.colwidth.reduce((a,b)=>a+b,0):0
   const style=[cellStyle(a),width?'width:'+width+'px':''].filter(Boolean).join(';')
   // Excelは段落区切りを別の行とみなす。結合セルの複数段落はセル内改行にする。
   const inner=body.replaceAll('</p><p>','<br>').replaceAll(/<\/?p>/g,'')
     .replaceAll('<br>','<br style="mso-data-placement:same-cell">')
   return `<${tag} colspan="${Number(a.colspan)||1}" rowspan="${Number(a.rowspan)||1}"${style?' style="'+style+'"':''}>${inner}</${tag}>`
 }
 const tag={paragraph:'p',pageTitle:'h1',heading:'h'+(a.level||1),bulletList:'ul',orderedList:'ol',taskList:'ul',listItem:'li',blockquote:'blockquote',detailsSummary:'summary',detailsContent:'div',table:'table',tableRow:'tr'}[node.type]
 return tag?`<${tag}>${body}</${tag}>`:body
}
function markdown(node){
 const a=node.attrs||{},children=node.content||[],inline=()=>children.map(markdown).join(''),blocks=()=>children.map(markdown).join('\n\n')
 if(node.type==='tableOfContents')return '目次'
 if(node.type==='text'){let value=node.text.replace(/([\\`*_\[\]~])/g,'\\$1');for(const mark of node.marks||[]){const wrap={bold:'**',italic:'*',strike:'~~'}[mark.type];if(wrap)value=wrap+value+wrap;else if(mark.type==='code'){const fence='`'.repeat(1+Math.max(0,...(node.text.match(/`+/g)||[]).map(s=>s.length)));value=fence+' '+node.text+' '+fence}else if(mark.type==='link')value='['+value+']('+String(mark.attrs.href).replace(/[()\s]/g,encodeURIComponent)+')'}return value}
 if(node.type==='image')return '[画像: '+(a.alt||'画像')+']'
 if(node.type==='bookmark')return '['+(a.title||a.url)+']('+a.url+')'
 if(node.type==='attachment'||node.type==='pdf')return '[ファイル: '+a.filename+']'
 if(node.type==='equation')return '$$'+a.formula+'$$'
 if(node.type==='callout')return ('> '+(a.icon||'')+' '+blocks().replace(/\n/g,'\n> ')).trim()
 if(node.type==='table')return children.flatMap((row,i)=>{
   const cells=(row.content||[]).map(cell=>markdown(cell).replace(/\n/g,' ').replace(/\|/g,'\\|'))
   return ['| '+cells.join(' | ')+' |',...(!i?['| '+cells.map(()=>'---').join(' | ')+' |']:[])]
 }).join('\n')
 if(node.type==='pageTitle'||node.type==='heading')return '#'.repeat(node.type==='pageTitle'?1:a.level||1)+' '+inline()
 if(node.type==='paragraph'||node.type==='detailsSummary')return inline()
 if(node.type==='hardBreak')return String.fromCharCode(32,32,10)
 if(node.type==='horizontalRule')return '---'
 if(node.type==='codeBlock'){const text=textOf(node),fence='`'.repeat(Math.max(3,1+Math.max(0,...(text.match(/`+/g)||[]).map(s=>s.length))));return fence+(a.language||'')+'\n'+text+'\n'+fence}
 if(node.type==='blockquote')return blocks().split('\n').map(s=>'> '+s).join('\n')
 if(['bulletList','orderedList','taskList'].includes(node.type))return children.map((child,index)=>{const prefix=node.type==='orderedList'?`${(a.start||1)+index}. `:node.type==='taskList'?`- [${child.attrs?.checked?'x':' '}] `:'- ';return prefix+markdown(child).replace(/\n/g,'\n'+' '.repeat(prefix.length))}).join('\n')
 return blocks()
}
export function clipboardContent(editor,whole=false){
 const {doc,selection}=editor.state
 if(!whole&&selection.$from.sameParent(selection.$to)&&selection.$from.parent.isTextblock){
   const inline=selection.$from.parent.content.cut(selection.$from.parentOffset,selection.$to.parentOffset)
   return clipboardBlocks([{type:'paragraph',content:inline.toJSON()||[]}])
 }
 return clipboardBlocks(whole?doc.toJSON().content:selection.content().content.toJSON()||[])
}
// 貼り付け先がExcelならHTMLの結合情報と書式、テキストのみならタブ区切りを使う。
function tabSeparated(rows){
 const {grid,width}=cellGrid(rows)
 return grid.map(entries=>{
   const fields=Array(width).fill('')
   for(const {cell,column} of entries){
     const value=cellText(cell)
     fields[column]=/[\r\n\t"]/.test(value)?'"'+value.replaceAll('"','""')+'"':value
   }
   return fields.join('\t')
 }).join('\r\n')
}
export function clipboardBlocks(blocks){
 if(blocks.length&&blocks.every(block=>block.type==='tableRow'))blocks=[{type:'table',content:blocks}]
 if(blocks.length===1&&blocks[0].type==='table'){
   const table=blocks[0]
   return {markdown:markdown(table),html:html(table),tableText:tabSeparated(table.content||[])}
 }

 const content={type:'doc',content:blocks};const headings=[],toc=[];const visit=node=>{if(node.type==='heading'){node._anchor='potion-heading-'+(headings.length+1);headings.push(node)}if(node.type==='tableOfContents')toc.push(node);for(const child of node.content||[])visit(child)};visit(content);const list='<ul>'+headings.map(node=>`<li style="margin-left:${((node.attrs?.level||1)-1)*20}px"><a href="#${node._anchor}">${escape(textOf(node)||'無題の見出し')}</a></li>`).join('')+'</ul>';for(const node of toc)node._toc=list;return {markdown:markdown(content),html:html(content)}}

// 構造と埋め込み画像はウィンドウ内だけで保持し、クリップボードには照合用IDを渡す。
export const copyType='application/x-potion-id'
let local,plain=false
document.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='v')plain=e.shiftKey
},true)
document.addEventListener('keyup',e=>{if(['v','shift','control','meta'].includes(e.key.toLowerCase()))plain=false},true)
window.addEventListener('blur',()=>{plain=false})
export const plainPaste=()=>plain

function remember(state,assets,whole=false){
  const {selection,doc}=state
  const slice=whole?doc.slice(doc.firstChild.nodeSize,doc.content.size):selection.content()
  const media={}
  slice.content.descendants(node=>{
    if(node.type.name==='image'&&assets[node.attrs.src])media[node.attrs.src]=assets[node.attrs.src]
  })
  return {id:crypto.randomUUID(),slice:slice.toJSON(),media}
}
export async function copyContent(editor,format='markdown',whole=false,assets={}){
  const value=clipboardContent(editor,whole)
  if(format==='html')return navigator.clipboard.writeText(value.html)
  const record=remember(editor.state,assets,whole)
  if(value.tableText!=null&&!whole){
    await navigator.clipboard.write([new ClipboardItem({
      'text/plain':new Blob([value.tableText],{type:'text/plain'}),
      'text/html':new Blob([value.html],{type:'text/html'})
    })])
    local={...record,text:value.tableText}
    return
  }
  await navigator.clipboard.writeText(value.markdown)
  local={...record,text:value.markdown}
}
export function copyEvent(view,event,cut=false,assets={}){
  if(view.state.selection.empty||view.composing||!event.clipboardData)return false
  const value=clipboardContent({state:view.state})
  local=remember(view.state,assets)
  event.clipboardData.setData('text/plain',value.tableText??value.markdown)
  if(value.tableText!=null)event.clipboardData.setData('text/html',value.html)
  event.clipboardData.setData(copyType,local.id)
  event.preventDefault()
  if(cut&&view.editable)view.dispatch(view.state.tr.deleteSelection().scrollIntoView())
  return true
}

function normalizeList(text){
  let fence=''
  return text.split('\n').map(line=>{
    const match=line.match(/^ {0,3}(\x60{3,}|~{3,})/)
    if(match){
      if(!fence)fence=match[1]
      else if(match[1].startsWith(fence))fence=''
    }
    return fence?line:line.replace(/^([ \t]*)-(?=[^\s\d-])/u,'$1- ')
  }).join('\n')
}
export function pasteText(editor,text,assets,data=null,asPlain=plain){
  const {state,view}=editor
  if(!editor.isEditable||view.composing)return false
  const literal=asPlain||state.selection.$from.parent.type.spec.code||editor.isActive('pageTitle')||editor.isActive('rawBlock')
  const id=data?.getData(copyType)
  if(!literal&&local&&(id===local.id||(!id&&text&&text===local.text))){
    const Slice=state.selection.content().constructor
    const slice=Slice.fromJSON(state.schema,local.slice)
    const tr=state.tr.replaceSelection(slice)
    Object.assign(assets,local.media)
    view.dispatch(tr.scrollIntoView())
    return true
  }
  if(!text)return false
  text=text.replace(/\r\n?/g,'\n')
  if(!literal&&/^(?:\s*[-*>+#~\x60]|\s*\d+[.)]\s)|\*\*?|__?|~~|\x60|\]\(|\|.*\|/m.test(text)){
    const warnings=new Set()
    const nodes=window.Note.fromMarkdown('# Paste\n\n'+normalizeList(text),'',warnings).content.slice(1)
    if(!warnings.size&&nodes.length){
      const one=nodes.length===1&&nodes[0].type==='paragraph'
      const content=one?nodes[0].content:nodes
      if(content?.length&&(!one||content.some(n=>n.marks?.length||n.type!=='text'))){
        if(editor.commands.insertContent(content))return true
      }
    }
  }
  const tr=state.tr
  if(asPlain)tr.setStoredMarks([])
  if(text.includes('\n')&&!literal){
    return editor.commands.insertContent(text.split('\n').map(line=>line?{type:'paragraph',content:[{type:'text',text:line}]}:{type:'paragraph'}))
  }
  view.dispatch(tr.insertText(text).scrollIntoView())
  return true
}
