// コピー専用の変換。埋込み画像の本体や認可情報をクリップボードへ出さない。
const escape=value=>String(value||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const textOf=node=>(node.text||'')+(node.content||[]).map(textOf).join('')
function html(node){
 const a=node.attrs||{},children=node.content||[],body=children.map(html).join('')
 if(node.type==='tableOfContents')return node._toc||'<ul></ul>'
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
 if(['tableCell','tableHeader'].includes(node.type)){const tag=node.type==='tableHeader'?'th':'td';return `<${tag} colspan="${Number(a.colspan)||1}" rowspan="${Number(a.rowspan)||1}">${body}</${tag}>`}
 const tag={paragraph:'p',pageTitle:'h1',heading:'h'+(a.level||1),bulletList:'ul',orderedList:'ol',taskList:'ul',listItem:'li',blockquote:'blockquote',detailsSummary:'summary',detailsContent:'div',table:'table',tableRow:'tr'}[node.type]
 return tag?`<${tag}>${body}</${tag}>`:body
}
function markdown(node){
 const a=node.attrs||{},children=node.content||[],inline=()=>children.map(markdown).join(''),blocks=()=>children.map(markdown).join('\n\n')
 if(node.type==='tableOfContents')return node._toc||'<ul></ul>'
 if(node.type==='heading')return `<a id="${node._anchor||''}"></a>\n\n`+'#'.repeat(a.level||1)+' '+inline()
 if(node.type==='text'){let value=escape(node.text).replace(/([\\`*_\[\]~])/g,'\\$1');for(const mark of node.marks||[]){const wrap={bold:'**',italic:'*',strike:'~~'}[mark.type];if(wrap)value=wrap+value+wrap;else if(mark.type==='underline')value='<u>'+value+'</u>';else if(mark.type==='code'){const fence='`'.repeat(1+Math.max(0,...(node.text.match(/`+/g)||[]).map(s=>s.length)));value=fence+' '+node.text+' '+fence}else if(mark.type==='link')value='['+value+']('+String(mark.attrs.href).replace(/[()\s]/g,encodeURIComponent)+')'}return value}
 if(node.type==='image')return a.reference?html(node):'[画像: '+escape(a.alt||'画像')+']'
 if(['columns','table','details','bookmark','attachment','pdf','equation','callout','breadcrumb'].includes(node.type))return html(node)
 if(node.type==='pageTitle'||node.type==='heading')return '#'.repeat(node.type==='pageTitle'?1:a.level||1)+' '+inline()
 if(node.type==='paragraph'||node.type==='detailsSummary')return inline()
 if(node.type==='hardBreak')return String.fromCharCode(32,32,10)
 if(node.type==='horizontalRule')return '---'
 if(node.type==='codeBlock'){const text=textOf(node),fence='`'.repeat(Math.max(3,1+Math.max(0,...(text.match(/`+/g)||[]).map(s=>s.length))));return fence+(a.language||'')+'\n'+text+'\n'+fence}
 if(node.type==='blockquote')return blocks().split('\n').map(s=>'> '+s).join('\n')
 if(['bulletList','orderedList','taskList'].includes(node.type))return children.map((child,index)=>{const prefix=node.type==='orderedList'?`${(a.start||1)+index}. `:node.type==='taskList'?`- [${child.attrs?.checked?'x':' '}] `:'- ';return prefix+markdown(child).replace(/\n/g,'\n'+' '.repeat(prefix.length))}).join('\n')
 return blocks()
}
export function clipboardContent(editor,whole=false){const content=whole?editor.state.doc.toJSON():{type:'doc',content:editor.state.selection.content().content.toJSON()||[]};return clipboardBlocks(content.content)}
export function clipboardBlocks(blocks){
 const content={type:'doc',content:blocks};const headings=[],toc=[];const visit=node=>{if(node.type==='heading'){node._anchor='potion-heading-'+(headings.length+1);headings.push(node)}if(node.type==='tableOfContents')toc.push(node);for(const child of node.content||[])visit(child)};visit(content);const list='<ul>'+headings.map(node=>`<li style="margin-left:${((node.attrs?.level||1)-1)*20}px"><a href="#${node._anchor}">${escape(textOf(node)||'無題の見出し')}</a></li>`).join('')+'</ul>';for(const node of toc)node._toc=list;return {markdown:markdown(content),html:html(content)}}
export async function copyContent(editor,format='markdown',whole=false){const value=clipboardContent(editor,whole);await navigator.clipboard.write([new ClipboardItem({'text/plain':new Blob([value[format]],{type:'text/plain'}),'text/html':new Blob([value.html],{type:'text/html'})})])}
export function copyEvent(view,event,cut=false){if(view.state.selection.empty||view.composing||!event.clipboardData)return false;const value=clipboardContent({state:view.state});event.clipboardData.setData('text/plain',value.markdown);event.clipboardData.setData('text/html',value.html);event.preventDefault();if(cut)view.dispatch(view.state.tr.deleteSelection().scrollIntoView());return true}
