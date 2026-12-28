import {Toggle,colors,blockExtensions,choices,insertBlock,refreshPaths} from './blocks.js'
import {blockSelection} from './block-selection.js'
import {setPageTitle} from './window-bar.js'
import {openBlockMenu} from './block-menu.js'
import {renderDiagram} from './diagrams.js'
import {editDiagram} from './diagram-editor.js'
import {TableOfContents,refreshOutline,outline,jump} from './toc.js'
import {fonts} from './settings.js'
import {Mark,markdownSyntax} from './vendor.js'
import {clipboardContent,copyContent,copyEvent} from './clipboard.js'
import {Column,Columns,insertColumns} from './columns.js'
import {icon as faIcon} from './icons.js'
import {v1 as MarkdownIt} from './vendor.js'
import {showEmojiPicker,closeEmojiPicker} from './emoji.js'
import {v2 as Editor,v0 as TiptapNode,v3 as mergeAttributes} from './vendor.js'
import {v4 as StarterKit} from './vendor.js'
import {v5 as Placeholder} from './vendor.js'
import {v6 as TableKit} from './vendor.js'
import {v7 as TaskList} from './vendor.js'
import {v8 as TaskItem} from './vendor.js'
import {v11 as DetailsContent} from './vendor.js'
import {v12 as Image} from './vendor.js'
import {v13 as CodeBlockLowlight} from './vendor.js'
import {v14 as PMDOMParser} from './vendor.js'
import {v15 as NodeSelection,v16 as TextSelection} from './vendor.js'
import {v17 as closeHistory} from './vendor.js'
import {v18 as createLowlight} from './vendor.js'
import {v19 as javascript} from './vendor.js'
import {v20 as python} from './vendor.js'
import {v21 as sql} from './vendor.js'
import {v22 as vbnet} from './vendor.js'
import {v23 as json} from './vendor.js'
import {v24 as xml} from './vendor.js'
import {v25 as powershell} from './vendor.js'

const TextColor=Mark.create({name:'textColor',addAttributes(){return {color:{default:'#7952dc',parseHTML:e=>e.getAttribute('data-color')||'#7952dc'}}},parseHTML(){return [{tag:'span[data-color]'}]},renderHTML({HTMLAttributes}){return ['span',{'data-color':HTMLAttributes.color,style:'color:'+HTMLAttributes.color},0]}})
const Highlight=Mark.create({
  name:'highlight',
  addAttributes(){return {color:{default:'#fff2a8',parseHTML:()=> '#fff2a8'}}},
  parseHTML(){return [{tag:'mark'}]},
  renderHTML({HTMLAttributes}) {
    const color=/^#[0-9a-f]{6}$/i.test(HTMLAttributes.color)?HTMLAttributes.color:'#fff2a8'
    return ['mark',{style:'background-color:'+color+';color:#29231b'},0]
  }
})
const $ = id => document.getElementById(id)
const mermaidSyntax=()=>({name:'Mermaid',keywords:{keyword:'graph flowchart subgraph end direction sequenceDiagram participant actor loop alt else opt par and rect classDiagram class stateDiagram state erDiagram gantt pie journey gitGraph mindmap timeline style classDef linkStyle',literal:'TD TB BT LR RL'},contains:[{scope:'comment',begin:/%%/,end:/$/},{scope:'string',begin:/"/,end:/"/},{scope:'operator',begin:/-->|---|==>|-\.->|<-->/},{scope:'number',begin:/\b\d+\b/}]})
const vbaSyntax=()=>({name:'VBA',case_insensitive:true,keywords:{keyword:'Option Explicit Base Compare Private Public Friend Global Static Dim ReDim Preserve As New Set Let Get Property Sub Function End Exit ByVal ByRef Optional ParamArray If Then Else ElseIf Select Case For Each To Step Next Do While Until Loop With Wend GoTo GoSub Return On Error Resume Call Const Enum Type Declare PtrSafe Lib Alias Implements Nothing Me Not And Or Xor Eqv Imp Mod Is Like Stop Debug Print Open Close Input Output Append Binary Random Read Write Lock Unlock Seek Put Erase RaiseEvent WithEvents Boolean Byte Integer Long LongLong LongPtr Single Double Currency Decimal Date String Object Variant',literal:'True False Empty Null'},contains:[{scope:'comment',begin:/['’]|\bRem\b/,end:/$/},{scope:'string',begin:/"/,end:/"/,contains:[{begin:/""/}]},{scope:'number',begin:/\b(?:&H[0-9a-f]+|\d+(?:\.\d+)?)\b/i}]})
const lowlight = createLowlight({ markdown:markdownSyntax, mermaid:mermaidSyntax, javascript, js: javascript, python, sql, vb: vbaSyntax, json, xml, powershell })
const languages = { markdown:'Markdown', mermaid:'Mermaid', javascript: 'JavaScript', js: 'JavaScript', text: 'プレーンテキスト', vb: 'VBA', sql: 'SQL Server', python: 'Python', json: 'JSON', xml: 'XML', powershell: 'PowerShell' }
let editor, assets = {}, generation = 0, revision = 0, savedJSON = '', loading = false
let hovered = null, dragBlock = null, dropTarget = null, menuItems = [], menuIndex = 0, menuMode = '', menuQuery = '', slashRange = null, dismissedSlash = null
let imagePosition = null, toastTimer, currentPath = '', warning = ''
let activeTab = null
const tabEditors = new Map(), retiredTabs=new Set()
const blank = () => ({ type: 'doc', content: [{ type: 'pageTitle' }, { type: 'paragraph' }] })

function el(tag, cls, text) { const item = document.createElement(tag); if (cls) item.className = cls; if (text !== undefined) item.textContent = text; return item }
function button(text, title, action) { const item = el('button', '', text); item.type = 'button'; item.title = title; item.onclick = action; return item }
function toast(text) { $('toast').textContent = text; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true }, 3500) }
function place(panel, x, y, above = false) { panel.hidden = false; const r = panel.getBoundingClientRect(); panel.style.left = `${Math.max(8, Math.min(x, innerWidth - r.width - 10))}px`; panel.style.top = `${Math.max(48, Math.min(above ? y - r.height - 8 : y, innerHeight - r.height - 10))}px` }
function sendAction(action) { closeMenu(); window.dispatchEvent(new CustomEvent('potion-action', {detail: action})) }
function dirtyState() { return JSON.stringify(editor.getJSON()) !== savedJSON }
function updateStatus() {
  requestAnimationFrame(()=>{refreshOutline(editor);refreshPaths(editor)})
  const title=editor.state.doc.firstChild.textContent||window.Note?.displayTitle?.()||'無題'
  $('crumb').textContent = [...(window.Note?.folderPath?.()||[]),title].join('/')
  setPageTitle(window.Note?.temporaryPage?.(activeTab)?'一時ページ — Potion':title+' — Potion')
}
function setDocAttr(name, value) { const tr = editor.state.tr.setDocAttribute(name, value); editor.view.dispatch(closeHistory(tr)); applyPageStyle() }
function applyPageStyle() {
  const attrs = editor.state.doc.attrs, paper = $('paper')
  paper.classList.toggle('wide', !!attrs.wide)
  paper.classList.toggle('small', !!attrs.small)
  // 標準に戻したときは環境設定の本文フォントを引き継ぐ。
  if (attrs.font === 'serif' || attrs.font === 'mono') paper.style.setProperty('--text-font', fonts[attrs.font])
  else paper.style.removeProperty('--text-font')
  const temporary=!!window.Note?.temporaryPage?.(activeTab)
  const emoji=$('emoji')
  emoji.disabled=temporary
  emoji.hidden=!temporary&&!attrs.icon
  $('add-icon').hidden=temporary||!!attrs.icon
  if(temporary){
    if(!emoji.querySelector('.private-icon'))emoji.replaceChildren(faIcon('private'))
    emoji.title='一時ページは閉じると破棄されます'
  }else{
    emoji.textContent=attrs.icon||''
    emoji.title='ページアイコンを変更'
  }
}

const Root = TiptapNode.create({
  name: 'doc', topNode: true, content: 'pageTitle block+',
  addAttributes() { return { icon: { default: '' }, wide: { default: false }, small: { default: false }, font: { default: 'sans' } } },
  // 閲覧時は本文の選択やコピーを保ち、ブロック操作やショートカット経由の変更も止める。
  dispatchTransaction({transaction,next}){
    if(!transaction.docChanged||this.editor.options.editable)next(transaction)
  },
})
const PageTitle = TiptapNode.create({
  name: 'pageTitle', priority: 1000, content: 'inline*', marks: '', defining: true,
  parseHTML: () => [{ tag: 'h1[data-page-title]' }], renderHTML: ({ HTMLAttributes }) => ['h1', mergeAttributes(HTMLAttributes, { 'data-page-title': '', class: 'page-title' }), 0],
  addKeyboardShortcuts() { return { Tab: () => { if (this.editor.state.selection.$from.parent.type.name !== 'pageTitle') return false; return this.editor.chain().focus().setTextSelection(this.editor.state.doc.firstChild.nodeSize + 1).run() }, Enter: () => { if (this.editor.state.selection.$from.parent.type.name !== 'pageTitle') return false; const pos = this.editor.state.doc.firstChild.nodeSize; return this.editor.chain().insertContentAt(pos, { type: 'paragraph' }).setTextSelection(pos + 1).run() } } },
})
const RawBlock = TiptapNode.create({ name: 'rawBlock', group: 'block', content: 'text*', marks: '', code: true, defining: true, parseHTML: () => [{ tag: 'pre[data-raw]' }], renderHTML: () => ['pre', { 'data-raw': '', class: 'raw-block' }, 0] })

// 本文とプレースホルダーを描画してから、大きな画像を一度に展開しないようにする。
const imageJobs = new WeakMap()
const decoders = [Promise.resolve(), Promise.resolve()]
function queueImage(dom, decode) {
  const painted = new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  const job = Promise.all([painted, decoders.shift()]).then(decode)
  decoders.push(job)
  imageJobs.set(dom, job)
}
const NoteImage = Image.extend({
  addAttributes() { return { ...this.parent?.(), width: { default: 600 }, align: {default:'center'}, reference: {default:''}, alt: { default: '' } } },
  addNodeView() { return ({ node, getPos, editor: ed }) => {
    let current = node
    const dom = el('figure', 'image-block'); dom.contentEditable = 'false'
    const img = el('img'); img.draggable = false; img.decoding = 'async'
    const handle = el('span', 'resize-handle'); handle.title = 'ドラッグして幅を変更'
    const controls = el('div', 'image-actions')
    const caption = el('input', 'image-caption'); caption.placeholder = 'キャプションを追加'; caption.setAttribute('aria-label', '画像の代替テキスト')
    const width = el('input'); width.type = 'number'; width.min = 48; width.max = 4096; width.setAttribute('aria-label', '画像の幅')
    const commit = attrs => { const pos = getPos(); if (typeof pos === 'number') ed.view.dispatch(closeHistory(ed.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, ...attrs }))) }
    caption.onchange = () => commit({ alt: caption.value }); width.onchange = () => commit({ width: Math.max(48, Math.min(4096, Number(width.value) || 600)) })
    controls.append(button('複製', '画像を複製', () => { const pos = getPos(); ed.chain().focus().insertContentAt(pos + current.nodeSize, current.toJSON()).run() }), width)
    handle.onpointerdown = event => { event.preventDefault(); const startX = event.clientX, startWidth = dom.getBoundingClientRect().width; handle.setPointerCapture(event.pointerId); handle.onpointermove = move => { dom.style.width = `${Math.max(48, Math.min(dom.parentElement.clientWidth, startWidth + (move.clientX - startX)*(current.attrs.align==='right'?-1:current.attrs.align==='center'?2:1)))}px` }; handle.onpointerup = () => { commit({ width: Math.round(dom.getBoundingClientRect().width) }); handle.onpointermove = handle.onpointerup = null }; handle.onpointercancel = () => { dom.style.width = `${current.attrs.width}px`; handle.onpointermove = handle.onpointerup = null } }
    for(const [align,label] of [['left','左揃え'],['center','中央揃え'],['right','右揃え']])controls.append(button(label,label,()=>commit({align})))
    const missing = el('div', 'image-missing', '参照先の画像を表示できません。ファイルの移動・削除や接続を確認してください。')
    const placeholder = el('div', 'image-loading', '読み込み中')
    let version = 0
    function loadImage(src) {
      const ticket = ++version
      const uri = assets[src] || (/^data:image\/(png|jpeg);base64,/.test(src || '') ? src : '')
      img.removeAttribute('src')
      imageJobs.delete(dom)
      img.hidden = true
      missing.hidden = !!uri
      placeholder.hidden = !uri
      dom.setAttribute('aria-busy', String(!!uri))
      if (!uri) return
      queueImage(dom, async () => {
        if (ticket !== version) return
        try {
          img.src = uri
          await img.decode()
          if (ticket === version) img.hidden = false
        } catch {
          if (ticket === version) missing.hidden = false
        } finally {
          if (ticket === version) {
            placeholder.hidden = true
            dom.setAttribute('aria-busy', 'false')
          }
        }
      })
    }
    function refresh() {
      const {alt, align, width: pixels} = current.attrs
      img.alt = caption.value = alt || ''
      dom.dataset.align = align || 'center'
      dom.style.marginLeft = align === 'left' ? '0' : 'auto'
      dom.style.marginRight = align === 'right' ? '0' : 'auto'
      dom.style.width = (pixels || 600) + 'px'
      width.value = pixels || 600
    }
    dom.append(img, placeholder, missing, controls, handle, caption)
    refresh(); loadImage(current.attrs.src)
    return {
      dom,
      update(next) {
        if (next.type !== node.type) return false
        if (next.attrs.src !== current.attrs.src) loadImage(next.attrs.src)
        current = next; refresh(); return true
      },
      destroy() { version++; img.removeAttribute('src') },
      stopEvent: event => event.target !== img && event.target !== dom,
      ignoreMutation: () => true,
    }
  } },
}).configure({ allowBase64: true })

const NoteCode = CodeBlockLowlight.extend({
  addAttributes() { return { ...this.parent?.(), lines: { default: false }, wrap: { default: false } } },
  addKeyboardShortcuts(){return {...this.parent?.(),'Mod-a':()=>{const {$from}=this.editor.state.selection;if($from.parent.type.name!=='codeBlock')return false;return this.editor.commands.setTextSelection({from:$from.start(),to:$from.end()})}}},
  addNodeView() { return ({ node, getPos, editor: ed }) => {
    let current = node, previewMode=true,rendered='',renderTicket=0,alive=true
    const dom = el('div', 'code-block'), bar = el('div', 'code-bar'), select = el('select'), actions = el('div', 'code-actions'), content = el('div', 'code-content'), numbers = el('div', 'line-numbers'), pre = el('pre'), code = el('code')
    bar.contentEditable = 'false'; numbers.contentEditable = 'false'; numbers.setAttribute('aria-hidden', 'true'); select.setAttribute('aria-label', 'コードの言語')
    for (const [id, name] of Object.entries(languages)) { const option = el('option', '', name); option.value = id; select.append(option) }
    const commit = attrs => ed.view.dispatch(closeHistory(ed.state.tr.setNodeMarkup(getPos(), undefined, { ...current.attrs, ...attrs })))
    select.onchange = () => commit({ language: select.value })
    const lineButton=button('行番号', '行番号を表示', () => commit({ lines: !current.attrs.lines }))
    const wrapButton=button('折り返し', 'コードを折り返す', () => commit({ wrap: !current.attrs.wrap }))
    actions.append(lineButton, wrapButton, button('コピー', 'コードをコピー', () => { navigator.clipboard.writeText(current.textContent).then(()=>toast('コードをコピーしました')).catch(()=>toast('コピーできません。本文を選択してコピーしてください')) }))
    const preview=el('div','mermaid-preview');preview.contentEditable='false'
    const mode=button('','コードモード',()=>{previewMode=!previewMode;refresh()})
    const visual=button('','ビジュアル編集',()=>{
      const original=current,owner=activeTab
      editDiagram(original.textContent,async value=>{
        if(owner!==activeTab)await Note.activateDiagramTab(owner)
        if(owner!==activeTab||ed!==editor||!ed.isEditable||ed.view.composing)throw Error('元のページの入力や切り替えを終えてから再試行してください。')
        // タブを切り替えると元のNodeViewは破棄される。同文の別ブロックを上書きしない。
        let pos=alive?getPos():undefined
        if(typeof pos!=='number'){
          ed.state.doc.descendants((node,at)=>{if(node===original)pos=at})
        }
        const target=typeof pos==='number'?ed.state.doc.nodeAt(pos):null
        if(!target||target.type!==original.type||target.attrs.language!=='mermaid'||target.textContent!==original.textContent)
          throw Error('元の図が変更または削除されています。編集中の図は「書き出す」で保存できます。')
        ed.view.dispatch(closeHistory(ed.state.tr.replaceWith(pos+1,pos+target.nodeSize-1,value?ed.schema.text(value):[])))
      },owner)
    });visual.append(faIcon('cubes'));visual.setAttribute('aria-label','ビジュアル編集')
    mode.className='mermaid-mode';visual.className='mermaid-edit';actions.append(mode,visual)
    const zoomTools=el('span','preview-zoom');let zoom=1
    function setZoom(value){
      zoom=Math.max(.25,Math.min(4,value))
      zoomLabel.textContent=Math.round(zoom*100)+'%'
      dom.style.setProperty('--code-zoom',zoom)
      const root=preview.querySelector('svg')
      if(root){
        const box=root.viewBox.baseVal
        root.style.maxWidth='none'
        root.style.width=box.width*zoom+'px';root.style.height=box.height*zoom+'px'
      }
      requestAnimationFrame(alignLines)
    }
    const zoomLabel=button('100%','倍率を戻す',()=>setZoom(1))
    zoomTools.append(button('−','縮小',()=>setZoom(zoom-.25)),zoomLabel,button('+','拡大',()=>setZoom(zoom+.25)))
    actions.prepend(zoomTools)
    bar.append(select, actions); pre.append(code); content.append(numbers, pre); dom.append(bar, content,preview)
    function refresh() { select.value = current.attrs.language || 'text'; numbers.hidden = !current.attrs.lines; numbers.replaceChildren(...current.textContent.split('\n').map((line,i)=>{const n=el('div','',i+1);n.dataset.line=line;return n}));dom.dataset.language=current.attrs.language; dom.classList.toggle('wrap', !!current.attrs.wrap)
      const diagram=current.attrs.language==='mermaid',markdown=current.attrs.language==='markdown',canPreview=diagram||markdown;mode.hidden=!canPreview;visual.hidden=!diagram;content.hidden=canPreview&&previewMode;preview.hidden=!canPreview||!previewMode
      lineButton.hidden=wrapButton.hidden=content.hidden
      if(!diagram||!current.textContent.trim()){
        renderTicket++;rendered='';imageJobs.delete(preview);preview.classList.remove('diagram-error')
        preview.textContent=diagram?'ビジュアル編集ボタンから図を作成できます。':''
      }
      if(markdown&&previewMode){preview.innerHTML=markdownParser.render(current.textContent);for(const a of preview.querySelectorAll('a'))a.removeAttribute('href')}
      mode.replaceChildren(faIcon(previewMode?'code':'preview'));mode.title=previewMode?'コードモード':'プレビューモード';mode.setAttribute('aria-label',mode.title)
      if(diagram&&previewMode&&current.textContent.trim()&&rendered!==current.textContent){
        rendered=current.textContent
        const ticket=++renderTicket
        preview.classList.remove('diagram-error')
        preview.textContent='図を描画しています…'
        imageJobs.set(preview,renderDiagram(rendered).then(svg=>{
          if(!alive||ticket!==renderTicket)return
          preview.innerHTML=svg;setZoom(zoom)
        }).catch(error=>{
          if(!alive||ticket!==renderTicket)return
          preview.textContent='図を表示できません。コードモードで確認してください。 '+error.message
          preview.classList.add('diagram-error')
        }))
      }
    }
    const alignLines=()=>{
      if(!alive||!current.attrs.lines||content.hidden)return
      const style=getComputedStyle(pre);numbers.style.font=style.font
      const sample=document.createElement('div');sample.style.cssText='position:absolute;visibility:hidden;padding:0;margin:0;overflow-wrap:anywhere;'
      sample.style.whiteSpace=current.attrs.wrap?'pre-wrap':'pre';sample.style.width=pre.clientWidth+'px';sample.style.font=style.font;sample.style.tabSize=style.tabSize
      dom.append(sample)
      for(const item of numbers.children){sample.textContent=item.dataset.line||' ';item.style.height=sample.getBoundingClientRect().height+'px'}sample.remove()
    }
    const observer=new ResizeObserver(alignLines);observer.observe(pre)
    refresh()
    return { dom, contentDOM: code, destroy(){observer.disconnect();alive=false;renderTicket++}, update(next) { if (next.type !== node.type) return false; current = next; refresh();requestAnimationFrame(alignLines); return true }, stopEvent: event => bar.contains(event.target)||preview.contains(event.target), ignoreMutation: mutation => mutation.type !== 'selection' && !code.contains(mutation.target) }
  } },
}).configure({ lowlight, defaultLanguage: 'text', enableTabIndentation: true })

const blockChoices = [
  ['text', 'テキスト', '通常のテキストを入力します。', 'T', 'text paragraph テキスト'],
  ['h1', '見出し1', '大きなセクション見出し。', 'H₁', 'heading h1 見出し1'],
  ['h2', '見出し2', '中くらいのセクション見出し。', 'H₂', 'heading h2 見出し2'],
  ['h3', '見出し3', '小さなセクション見出し。', 'H₃', 'heading h3 見出し3'],
  ['task', 'ToDoリスト', 'チェックボックスでタスクを管理。', '☑', 'todo task check チェック'],
  ['bullet', '箇条書きリスト', 'シンプルな箇条書き。', '≡', 'bullet list 箇条書き'],
  ['number', '番号付きリスト', '番号で順番を付けます。', '1.', 'ordered list 番号'],
  ['toggle', 'トグルリスト', '中のブロックを折りたたみます。', '▸', 'toggle details トグル 折りたたみ'],
  ['quote', '引用', '引用文を目立たせます。', '❞', 'quote 引用'],
  ['table', 'テーブル', 'シンプルな表を追加します。', '▦', 'table テーブル 表'],
  ['toc', '目次', '見出しから自動更新されるリンク付き目次。', '≡', 'toc contents 目次'],
  ['image', '画像', 'PNG・JPEGを追加します。', '▧', 'image picture 画像'],
  ['code', 'コード', 'コードを読みやすく表示します。', '<>', 'code コード sql python vba'],
  ['divider', '区切り線', 'ブロックを視覚的に分けます。', '―', 'divider horizontal 区切り'],
  ...choices,
  ...[2,3,4].map(count=>['columns'+count,count+'列','ブロックを横に並べます。','▦','columns カラム 列 '+count]),
]

const blocks=blockSelection({getEditor:()=>editor,getAssets:()=>assets,closeMenu,notify:toast,showHandle})
let blockPanel
function closeMenu() {
  blockPanel?.cleanup();blockPanel=null
  $('menu').hidden = true; menuMode = ''; menuItems = []; slashRange = null
}
function renderMenu(items, title, x, y, { compact = false, input = false } = {}) {
  const menu = $('menu'); menu.replaceChildren(); menuItems = items; menuIndex = Math.min(menuIndex, Math.max(0, items.length - 1))
  menu.setAttribute('aria-label',title)
  menu.append(el('div', 'menu-heading', title))
  if (input) { const search = el('input', 'menu-input'); search.placeholder = 'ブロックを検索…'; search.value = menuQuery; search.oninput = () => { menuQuery = search.value; menuIndex = 0; showChoices(x, y, true) }; menu.append(search) }
  items.forEach((item, i) => { const row = button('', '', () => item.run()); row.className = `menu-item${compact ? ' compact' : ''}${i === menuIndex ? ' active' : ''}`; row.setAttribute('role', 'option'); row.setAttribute('aria-selected', String(i === menuIndex)); const glyph=el('span','menu-icon');glyph.style.color=item.color||'';glyph.append(faIcon(item.symbol||({'＋':'plus','↓':'save','↗':'export','↶':'undo','↷':'redo','⏻':'exit','↔':'layout','A':'font','T':'font','☑':'checklist','≡':'list','1.':'ordered','▸':'right','❞':'quote','―':'minus','▦':'table','▧':'image','<>':'code','H₁':'heading','H₂':'heading','H₃':'heading','✂':'cut','⧉':'copy','▤':'paste','B':'bold','I':'italic','U':'underline','S':'strike','⠿':'grip','↳':'right','↑':'up','×':'trash','↓':'save'})[item.icon]||'file'));row.append(glyph); const label = el('span'); label.append(el('strong', '', item.label)); if (item.description && !compact) label.append(el('small', '', item.description)); row.append(label); if (item.shortcut) row.append(el('span', 'menu-shortcut', item.shortcut)); row.onmouseenter = () => { menuIndex = i; highlightMenu() }; row.onmousedown = event => event.preventDefault(); menu.append(row) })
  if (!items.length) menu.append(el('div', 'menu-heading', '一致するブロックがありません'))
  menu.append(el('div', 'menu-footer', '↑↓ 移動　 Enter 選択　 Esc 閉じる'))
  menu.setAttribute('role', 'listbox'); place(menu, x, y)
  if (input) { const search = menu.querySelector('input'); search.focus(); search.setSelectionRange(search.value.length, search.value.length) }
}
function highlightMenu() { $('menu').querySelectorAll('.menu-item').forEach((row, i) => { row.classList.toggle('active', i === menuIndex); row.setAttribute('aria-selected', String(i === menuIndex)); if (i === menuIndex) row.scrollIntoView({ block: 'nearest' }) }) }
function showChoices(x, y, input = false) { const q = menuQuery.toLowerCase(); renderMenu(blockChoices.filter(c => (c[1] + c[4]).toLowerCase().includes(q)).map(c => ({ label: c[1], description: c[2], icon: c[3], symbol:choices.includes(c)?c[3]:null, run: () => chooseBlock(c[0]) })), '基本ブロック', x, y, { input }) }
function chooseBlock(kind) {
  const range = slashRange && { ...slashRange }; closeMenu()
  let chain = editor.chain().focus()
  if (range) chain = chain.deleteRange(range)
  chain.run()
  if(choices.some(c=>c[0]===kind)){insertBlock(editor,kind);return}
  if(kind.startsWith('columns')){if(!insertColumns(editor,Number(kind.slice(-1))))toast('本文の段落や見出しで選んでください');return}
  if (kind === 'image') { imagePosition=editor.state.selection.from;imageMenu();return }
  if (kind === 'text') editor.chain().focus().clearNodes().setParagraph().run()
  else if (/^h[123]$/.test(kind)) editor.chain().focus().clearNodes().setHeading({ level: Number(kind[1]) }).run()
  else if (kind === 'bullet') editor.chain().focus().toggleBulletList().run()
  else if (kind === 'number') editor.chain().focus().toggleOrderedList().run()
  else if (kind === 'task') editor.chain().focus().toggleTaskList().run()
  else if (kind === 'quote') editor.chain().focus().toggleBlockquote().run()
  else if (kind === 'toc') {if(!editor.state.doc.content.content.some(n=>n.type.name==='tableOfContents'))editor.chain().focus().insertContentAt(editor.state.doc.firstChild.nodeSize,{type:'tableOfContents'}).run()}
  else if (kind === 'code') editor.chain().focus().setCodeBlock({ language: 'text' }).run()
  else if (kind === 'divider') editor.chain().focus().setHorizontalRule().run()
  else if (kind === 'table') editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
  else if (kind === 'toggle') editor.chain().focus().setDetails().run()
  editor.view.dispatch(closeHistory(editor.state.tr)); updateOverlays()
}
function checkSlash() {
  if (editor.view.composing || document.activeElement !== editor.view.dom || !editor.state.selection.empty) return
  const { $from } = editor.state.selection
  if (!['paragraph', 'heading'].includes($from.parent.type.name)) return
  const before = $from.parent.textBetween(0, $from.parentOffset, '\n')
  const match = /^\/([^\n]{0,60})$/.exec(before)
  if (!match || $from.parentOffset !== $from.parent.content.size) { if (menuMode === 'slash') closeMenu(); return }
  const signature = `${$from.start()}:${before}`
  if (signature === dismissedSlash) return
  if (menuMode !== 'slash' || menuQuery !== match[1]) menuIndex = 0
  menuMode = 'slash'; menuQuery = match[1]; slashRange = { from: $from.start(), to: $from.pos }
  const rect = editor.view.coordsAtPos($from.pos); showChoices(rect.left, rect.bottom + 8)
}

function linkMenu() {
  const selection = { from: editor.state.selection.from, to: editor.state.selection.to }; const rect = editor.view.coordsAtPos(selection.from)
  closeMenu(); menuMode = 'link'; const menu = $('menu'); menu.replaceChildren(el('div', 'menu-heading', 'リンク先'))
  const input = el('input', 'menu-input'); input.placeholder = 'https://example.com'; input.value = editor.getAttributes('link').href || ''; menu.append(input)
  function apply() { const value = input.value.trim(); if (value && !/^(https?:|mailto:)/i.test(value)) { toast('https://、http://、mailto: のリンクを入力してください'); return } closeMenu(); const chain = editor.chain().focus().setTextSelection(selection).extendMarkRange('link'); if (value) chain.setLink({ href: value }).run(); else chain.unsetLink().run() }
  menu.append(button('適用', 'リンクを適用', apply), button('リンクを解除', 'リンクを解除', () => { input.value = ''; apply() })); input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); apply() } }; place(menu, rect.left, rect.bottom + 8); input.focus(); input.select()
}

function textColorMenu(){
 const {from,to}=editor.state.selection,rect=$('bubble').getBoundingClientRect()
 renderMenu(colors.map(([label,color])=>({label,symbol:'font',color,run:()=>{closeMenu();const chain=editor.chain().focus().setTextSelection({from,to});(color?chain.setMark('textColor',{color}):chain.unsetMark('textColor')).run()}})),'文字色',rect.left,rect.bottom+6,{compact:true})
}
function format(kind) { if(kind==='color'){textColorMenu();return}if(kind==='highlight'){editor.chain().focus().toggleMark('highlight').run();return} if (kind === 'link') { linkMenu(); return } if (kind === 'type') { const rect = $('bubble').getBoundingClientRect(); menuMode = 'convert'; menuQuery = ''; showChoices(rect.left, rect.bottom + 6, true); return } const commands = { bold: 'toggleBold', italic: 'toggleItalic', underline: 'toggleUnderline', strike: 'toggleStrike', code: 'toggleCode' }; editor.chain().focus()[commands[kind]]().run() }
document.querySelectorAll('[data-format]').forEach(item => { item.onmousedown = e => e.preventDefault(); item.onclick = () => format(item.dataset.format) })

function updateOverlays() {
  if (!editor || loading) return
  const { selection } = editor.state
  const bubble = $('bubble'); bubble.hidden = true; $('table-tools').hidden = true
  if(!editor.isEditable)return
  if (menuMode === 'context'||blockPanel||blocks.active()) return
  if (!selection.empty && !(selection instanceof NodeSelection) && !editor.isActive('codeBlock') && !editor.isActive('rawBlock') && selection.$from.parent.type.name !== 'pageTitle' && !editor.view.composing) {
    const a = editor.view.coordsAtPos(selection.from), b = editor.view.coordsAtPos(selection.to)
    place(bubble, b.right + 14, b.bottom + 8)
    document.querySelectorAll('[data-format]').forEach(item => item.setAttribute('aria-pressed', String(editor.isActive(item.dataset.format))))
  }
  if (editor.isActive('table') && menuMode === '') {
    const cell = editor.view.domAtPos(selection.from).node.parentElement?.closest('td,th'), table = cell?.closest('table')
    if (table) { const r = table.getBoundingClientRect(); place($('table-tools'), r.left, r.top, true) }
  }
  checkSlash()
}

function hoveredBlock(target) {
  let dom = target.closest('.note-callout,.note-bookmark,.note-equation,.note-breadcrumb,.note-attachment,.note-pdf,.toc-block,.code-block,.image-block,.tableWrapper,[data-type=details],summary,p,h1,h2,h3,h4,h5,h6,li,blockquote,hr,pre')
  if (!dom || !editor.view.dom.contains(dom) || dom.classList.contains('page-title')) return null
  if (dom.closest('.toc-block')) dom=dom.closest('.toc-block')
  else if (dom.closest('.tableWrapper')) dom = dom.closest('.tableWrapper')
  else if (dom.closest('.code-block')) dom = dom.closest('.code-block')
  else if (dom.tagName === 'SUMMARY') dom = dom.closest('[data-type=details]')
  else if (dom.parentElement.tagName === 'LI') dom = dom.parentElement
  else if (dom.parentElement.parentElement?.matches('li[data-checked]')) dom = dom.parentElement.parentElement
  if(dom.parentElement?.matches('blockquote')&&dom.parentElement.childElementCount===1)dom=dom.parentElement
  let found = null
  editor.state.doc.descendants((node, pos) => { if (found) return false; if (node.isBlock && editor.view.nodeDOM(pos) === dom) { found = { node, pos, dom }; return false } })
  return found
}
function showHandle(target, x, y) {
  if(!editor?.isEditable)return
  if (dragBlock || menuMode || blocks.selecting() || target.closest('#handles')) return
  const block = hoveredBlock(target)
  if(hovered?.dom.isConnected&&!$('handles').hidden&&block?.dom!==hovered.dom){
    const row=hovered.dom.getBoundingClientRect(),handle=$('handles').getBoundingClientRect()
    if(x>=handle.left-4&&x<=row.left&&y>=row.top&&y<=row.bottom)return
  }
  if (!block) {
    // 本文とボタンの間の余白も移動経路に含める。速度やhoverの偶然に依存させない。
    if (hovered?.dom.isConnected && !$('handles').hidden) {
      const body = hovered.dom.getBoundingClientRect(), handle = $('handles').getBoundingClientRect()
      if (x >= handle.left-6 && x <= body.right && y >= Math.min(body.top,handle.top)-6 && y <= Math.max(body.bottom,handle.bottom)+6) return
    }
    $('handles').hidden = true; return
  }
  hovered = block; const rect = (block.dom.querySelector(':scope > div > summary')||block.dom).getBoundingClientRect()
  const style=getComputedStyle(block.dom),line=parseFloat(style.lineHeight)||parseFloat(style.fontSize)*1.6,size=Math.max(12,Math.min(24,line/2))
  const center=rect.top+rect.height/2
  $('handles').style.setProperty('--handle-size',size+'px')
  $('handles').hidden=false;$('handles').style.left=`${Math.max(4,block.dom.getBoundingClientRect().left-size*2-10)}px`;$('handles').style.top=`${Math.max(64,center-size/2)}px`
}
function blockMenu(point,extra=[]) {
  if(!hovered||!editor.isEditable||editor.view.composing)return
  const block=hoveredBlock(hovered.dom)
  if(!block)return
  closeMenu()
  hovered=block;menuMode='block'
  $('bubble').hidden=true;$('table-tools').hidden=true;$('handles').hidden=true
  const batch=blocks.group(block.pos)
  if(!batch)blocks.reset()
  blockPanel=openBlockMenu(editor,block,{point,batch,menu:$('menu'),colors,extra,close:closeMenu,
    notify:toast,add:()=>$('add-block').click()})
}
$('drag-block').onclick=()=>blockMenu()
$('add-block').onmousedown = e => e.preventDefault()
$('add-block').onclick = () => { if (!hovered) return; const pos = hovered.pos + hovered.node.nodeSize; editor.chain().focus().insertContentAt(pos, { type: 'paragraph' }).setTextSelection(pos + 1).run(); const rect = editor.view.coordsAtPos(pos + 1); menuMode = 'insert'; menuQuery = ''; menuIndex = 0; showChoices(rect.left, rect.bottom + 6, true) }
let dragPreview=null,dragFrame=0
function clearDrag() {cancelAnimationFrame(dragFrame);dragPreview?.remove();dragPreview=null;dragBlock?.dom.classList.remove('drag-source');dragBlock=dropTarget=null;$('drop-line').hidden=true;$('handles').hidden=true}
function movePreview(x,y){cancelAnimationFrame(dragFrame);dragFrame=requestAnimationFrame(()=>{if(dragPreview)dragPreview.style.transform=`translate(${x+16}px,${y+12}px)`})}
$('drag-block').ondragstart = event => {
  if(!hovered || hovered.node.type.name==='tableOfContents' || editor.view.composing){event.preventDefault();return}
  const batch=blocks.group(hovered.pos)
  if(!batch)blocks.reset()
  dragBlock={...hovered,batch,doc:editor.state.doc};event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('application/x-potion-block',String(hovered.pos));event.dataTransfer.setData('text/plain',batch?batch.blocks().map(node=>node.textContent).join('\n'):hovered.node.textContent)
  dragPreview=el('div','drag-preview');const copy=hovered.dom.cloneNode(true)
  for(const node of [copy,...copy.querySelectorAll('*')]){node.removeAttribute('id');node.removeAttribute('contenteditable');node.removeAttribute('tabindex')}
  if(batch){
    dragPreview.classList.add('multi-preview')
    dragPreview.textContent=batch.count+'ブロックを移動'
  }else{
    dragPreview.append(copy)
    dragPreview.style.width=Math.min(hovered.dom.getBoundingClientRect().width,560)+'px'
  }
  dragPreview.setAttribute('aria-hidden','true');document.body.append(dragPreview)
  const transparent=document.createElement('canvas');transparent.width=transparent.height=1;event.dataTransfer.setDragImage(transparent,0,0)
  movePreview(event.clientX,event.clientY);if(!batch)hovered.dom.classList.add('drag-source');closeMenu();$('bubble').hidden=true
}
$('drag-block').ondragend=clearDrag
document.addEventListener('dragover', event => {
  if (!dragBlock) return
  movePreview(event.clientX,event.clientY)
  const block=hoveredBlock(event.target)
  event.preventDefault()
  const line=$('drop-line')
  if(!block){dropTarget=null;line.hidden=true;return}
  const {dom,pos,node}=block
  let r=dom.getBoundingClientRect()
  const y=event.clientY
  const toggle=node.type.name==='details'
  const summary=toggle&&dom.querySelector('summary')
  const inBody=event.target.closest('[data-type=detailsContent],.callout-body')
  const inside=(toggle||node.type.name==='callout')&&event.clientX>r.left+18&&
    (inBody&&dom.contains(inBody)||y>r.top+3&&y<r.bottom-3)
  let after=y>r.top+r.height/2
  if(inside){
    const body=dom.querySelector(toggle?'[data-type=detailsContent]':'.callout-body')
    r=body.getBoundingClientRect()
    if(!r.width&&summary)r=summary.getBoundingClientRect()
    after=!toggle||!!inBody&&dom.contains(inBody)
    dropTarget={pos:pos+node.nodeSize-(toggle?2:1),inside:true,first:!after,open:toggle&&!node.attrs.open?pos:null}
  }else dropTarget={pos,after}
  line.hidden=false;line.style.left=r.left+'px';line.style.top=(after?r.bottom:r.top)+'px';line.style.width=r.width+'px'
  const scroll = $('scroll'); if (event.clientY > innerHeight - 55) scroll.scrollTop += 14; else if (event.clientY < 100) scroll.scrollTop -= 14
}, true)
document.addEventListener('drop', event => {
  if (!dragBlock) return
  event.preventDefault();event.stopPropagation()
  const source=dragBlock,target=dropTarget
  clearDrag()
  blocks.move(source,target)
}, true)

async function importFiles(files, pos = editor.state.selection.from) {
  if(!editor.isEditable)return
  const session = generation
  for (const file of files) {
    if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 8 * 1024 * 1024) { toast('8MB以下のPNG・JPEGを選んでください'); continue }
    const uri = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file) }).catch(() => null)
    if (!uri || session !== generation) continue
    const image = await window.Note.importImage(uri).catch(error => ({error: error.message}))
    if (session !== generation) return
    if (!image || image.error) { toast(image?.error || '画像を読み込めません'); continue }
    assets[image.key] = image.uri
    pos = Math.max(editor.state.doc.firstChild.nodeSize, Math.min(pos, editor.state.doc.content.size))
    editor.chain().focus().insertContentAt(pos, { type: 'image', attrs: { src: image.key, width: Math.min(600, image.width), alt: file.name || '' } }).run()
    pos = editor.state.selection.to
  }
}
function imageMenu(){
 if(Note.sharedPage?.()){closeMenu();$('image-file').click();return}
 const rect=editor.view.coordsAtPos(imagePosition??editor.state.selection.from);menuMode='image'
 renderMenu([
  {symbol:'image',label:'画像を埋め込む',description:'ページ内に保存します。',run:()=>{closeMenu();$('image-file').click()}},
  {symbol:'link',label:'画像ファイルを参照',description:'移動・削除すると表示できなくなります。',run:async()=>{const session=generation,pos=imagePosition;closeMenu();toast('内容を読み取れません。形式・画像サイズを確認してください。');try{const image=await Note.referenceImage();if(image.cancelled||session!==generation)return;assets[image.key]=image.uri;editor.chain().focus().insertContentAt(Math.max(editor.state.doc.firstChild.nodeSize,pos),{type:'image',attrs:{src:image.key,reference:image.reference,width:Math.min(600,image.width),alt:image.reference.split(/[\\/]/).pop()}}).run()}catch(error){toast(error.message)}}}
 ],'画像の追加',rect.left,rect.bottom+6)
}
$('image-file').onchange = event => { importFiles([...event.target.files], imagePosition ?? editor.state.selection.from); event.target.value = ''; imagePosition = null }

function pageMenu(section='page') {
  closeMenu(); menuMode='page';const r=$('page-menu').getBoundingClientRect(),attrs=editor.state.doc.attrs
  const run=action=>()=>{closeMenu();sendAction(action)}
  const back={symbol:'back',label:'戻る',run:()=>pageMenu()}
  let items,title='ページ'
  if(section==='appearance'){
    title='外観とレイアウト';items=[back,{symbol:'layout',label:'左右の余白を縮小',shortcut:attrs.wide?'オン':'オフ',run:()=>{setDocAttr('wide',!attrs.wide);pageMenu(section)}},{symbol:'font',label:'文字を小さく',shortcut:attrs.small?'オン':'オフ',run:()=>{setDocAttr('small',!attrs.small);pageMenu(section)}}]
  }else if(section==='export'){
    title='書き出す';items=[back,...[['markdown','Markdown'],['html','HTML'],['text','テキストファイル'],['pdf','PDF']].map(([format,label])=>({symbol:'file',label,run:run({type:section,format})}))]
  }else items=[
    {symbol:'copy',label:'ページのコンテンツをコピー',run:run('copy')},
    {symbol:'copy',label:Note.sharedPage?.()?'個人ページにコピー':'複製',run:run('duplicate')},
    {symbol:'layout',label:'外観とレイアウト',shortcut:'›',run:()=>pageMenu('appearance')},
    {symbol:'import',label:'開く',shortcut:'Ctrl+O',run:run('open')},
    {symbol:'export',label:'書き出す',shortcut:'›',run:()=>pageMenu('export')},
    {symbol:'file',label:'パスワード保護',run:run('password')},
    {symbol:'file',label:'印刷',run:run('print')},
    {symbol:'save',label:'保存',shortcut:'Ctrl+S',run:run('save')},
    {symbol:'redo',label:'保存してPotionを再起動',run:run('restart')},
    {symbol:'exit',label:'保存してPotionを終了',run:run('exit')},
    {symbol:'exit',label:'強制実行…',run:run('force')},
  ]
  if(section==='page'){
    if(Note.temporaryPage?.()){
      title='一時ページ · 閉じると破棄'
      items=items.filter(item=>!['複製','パスワード保護','保存','書き出す'].includes(item.label))
      for(const item of items)item.label=item.label.replace('保存してPotionを','Potionを')
    }else if(Note.externalFile?.()||Note.sharedPage?.())items=items.filter(item=>item.label!=='パスワード保護')
    else {
      items.splice(2,0,{id:'shared-publish',symbol:'link',label:'共有ページにコピー',run:run('publish')})
      if(Note.canSaveTemplate?.())items.splice(3,0,{id:'template-save',symbol:'layout',label:'テンプレートとして保存',run:run('template-save')})
    }
    if(!editor.isEditable)items=items.filter(item=>!['外観とレイアウト','保存'].includes(item.label))
  }
  renderMenu(items,title,r.right-290,r.bottom+6,{compact:true})
  items.forEach((item,i)=>{if(item.id)$('menu').querySelectorAll('.menu-item')[i].id=item.id})
  if(section==='appearance'){
    const options=el('div','font-options')
    for(const [id,label] of [['sans','標準'],['serif','明朝'],['mono','等幅']]){
      const item=button('',label,()=>{setDocAttr('font',id);pageMenu(section)})
      item.style.fontFamily=id==='sans'?'var(--text-font)':fonts[id]
      item.append(el('span','','Ag'),el('small','',label))
      item.setAttribute('aria-pressed',String(attrs.font===id));options.append(item)
    }
    $('menu').prepend(options)
  }
  if(section==='page'){const info=window.Note.pageMetadata?.()||{},footer=el('div','page-metadata');footer.textContent=info.updatedAt?'最終更新 · '+(info.updatedBy||'この端末')+'\n'+new Date(info.updatedAt).toLocaleString():'更新情報は次の保存時に記録されます';$('menu').append(footer)}
  place($('menu'),r.right-290,r.bottom+6)
}
$('page-menu').onclick = () => pageMenu(); $('open').onclick = () => sendAction('open'); $('save').onclick = () => sendAction('save')
function iconMenu() { closeMenu();showEmojiPicker($('emoji').hidden?$('add-icon'):$('emoji'),window.Note.getRecentEmoji?.()||[],icon=>{setDocAttr('icon',icon);if(icon)window.Note.rememberEmoji?.(icon)}) }
$('add-icon').onclick = iconMenu; $('emoji').onclick = iconMenu
for (const [label, command] of [['行＋', 'addRowAfter'], ['列＋', 'addColumnAfter'], ['行−', 'deleteRow'], ['列−', 'deleteColumn'], ['見出し', 'toggleHeaderRow'], ['表を削除', 'deleteTable']]) { const item = button(label, label, () => editor.chain().focus()[command]().run()); item.onmousedown = e => e.preventDefault(); $('table-tools').append(item) }
$('end-space').onclick = () => { if (editor.state.doc.lastChild.type.name !== 'paragraph') editor.commands.insertContentAt(editor.state.doc.content.size, { type: 'paragraph' }); editor.commands.focus('end') }
let pointer=null
$('scroll').addEventListener('scroll', () => { $('handles').hidden = true; if (menuMode === 'slash'||blockPanel) closeMenu(); updateOverlays();requestAnimationFrame(()=>{if(pointer){const target=document.elementFromPoint(pointer.x,pointer.y);if(target&&!target.closest('.popover'))showHandle(target,pointer.x,pointer.y)}}) })
document.addEventListener('mousemove', event => { pointer={x:event.clientX,y:event.clientY};if (event.buttons === 0 && event.target instanceof Element && !event.target.closest('.popover')) showHandle(event.target, event.clientX, event.clientY) })
document.addEventListener('mouseleave', () => { if (!dragBlock && !menuMode) $('handles').hidden = true })

function contextMenu(event) {
  if(event.target.closest('.block-panel input'))return
  event.preventDefault()
  if(event.target.closest('.block-panel'))return
  if(event.target.closest('#drag-block')){blockMenu();return}
  if (editor.view.composing || !editor.isEditable) return
  closeMenu(); $('bubble').hidden=true; menuMode='context'; menuIndex=0
  const input=event.target.closest('input,textarea')
  const single=event.target.closest('.callout-body > p:only-child')
  const block=hoveredBlock(single&&!blocks.active()?single.closest('.note-callout'):event.target)
  const at=editor.view.posAtCoords({left:event.clientX,top:event.clientY})
  if(!block||input||!blocks.contains(block.pos))blocks.reset()
  if (!input && !blocks.active() && editor.view.dom.contains(event.target) && at) {
    const selection=editor.state.selection
    if(selection.empty || at.pos < selection.from || at.pos > selection.to) editor.commands.setTextSelection(at.pos)
  }
  const selection=editor.state.selection, start=input?.selectionStart, end=input?.selectionEnd
  const selected=input ? input.value.slice(start,end) : editor.state.doc.textBetween(selection.from,selection.to,'\n')
  const session=generation, documentBefore=editor.state.doc
  const restore=()=>{if(input){input.focus();input.setSelectionRange(start,end)}else {editor.commands.focus();editor.view.dispatch(editor.state.tr.setSelection(selection))}}
  const clipboard=async action=>{
    closeMenu(); restore()
    try {
      let text
      if(action==='paste') text=await navigator.clipboard.readText()
      else if(input)await navigator.clipboard.writeText(selected)
      else await copyContent(editor)
      if(session!==generation || editor.state.doc!==documentBefore || (input && input.value.slice(start,end)!==selected)) return
      if(action==='cut' || action==='paste') {
        restore()
        if(input){input.setRangeText(action==='cut'?'':text,start,end,'end');input.dispatchEvent(new Event('input',{bubbles:true}))}
        else if(action==='cut') editor.commands.deleteSelection()
        else if(text) editor.commands.insertContent({type:'text',text})
      }
    } catch { toast(action==='paste'?'貼り付けは Ctrl+V を使ってください':'コピー・切り取りは Ctrl+C / Ctrl+X を使ってください') }
  }
  const items=[]
  if(selected||(!input&&!selection.empty)) items.push({icon:'✂',label:'切り取り',shortcut:'Ctrl+X',run:()=>clipboard('cut')},{icon:'⧉',label:'コピー',shortcut:'Ctrl+C',run:()=>clipboard('copy')})
  if(!input&&!selection.empty)items.push({symbol:'code',label:'HTMLとしてコピー',run:()=>{closeMenu();restore();copyContent(editor,'html').catch(()=>toast('コピーできませんでした'))}})
  if(input || editor.view.dom.contains(event.target)) items.push({icon:'▤',label:'テキストを貼り付け',shortcut:'Ctrl+V',run:()=>clipboard('paste')})
  if(!input && selected && selection.$from.parent.type.name!=='pageTitle') {
    for(const [icon,label,command] of [['B','太字','toggleBold'],['I','斜体','toggleItalic'],['U','下線','toggleUnderline'],['S','取り消し線','toggleStrike']]) items.push({icon,label,run:()=>{closeMenu();restore();editor.chain().focus()[command]().run()}})
  }
  if(!input) items.push({icon:'↶',label:'元に戻す',shortcut:'Ctrl+Z',run:()=>{closeMenu();editor.chain().focus().undo().run()}},
    {icon:'↷',label:'やり直す',shortcut:'Ctrl+Y',run:()=>{closeMenu();editor.chain().focus().redo().run()}})
  if(!input&&!Note.temporaryPage?.())items.push({icon:'↓',label:'保存',shortcut:'Ctrl+S',run:()=>{closeMenu();sendAction('save')}})
  if(block&&!input){
    hovered=block
    const symbols={'✂':'cut','⧉':'copy','▤':'paste','B':'bold','I':'italic','U':'underline','S':'strike','↶':'undo','↷':'redo','↓':'save'}
    blockMenu({x:event.clientX,y:event.clientY},items.map(item=>({...item,symbol:item.symbol||symbols[item.icon]})))
    return
  }
  renderMenu(items, selected?'選択したテキスト':block?'ブロック':'Potion', event.clientX,event.clientY,{compact:true})
  $('menu').setAttribute('role','menu'); $('menu').setAttribute('aria-label','右クリックメニュー')
  $('menu').querySelectorAll('.menu-item').forEach(row=>{row.setAttribute('role','menuitem');row.removeAttribute('aria-selected')})
  $('menu').querySelector('.menu-item')?.focus()
}
document.addEventListener('contextmenu',contextMenu)
document.addEventListener('mousedown', event => { if (!event.target.closest('.popover,#handles,[data-format],#page-menu,#add-icon,#emoji')) closeMenu() })
document.addEventListener('keydown', event => {
  if (event.isComposing || editor?.view.composing || event.keyCode === 229) return
  if(event.target.closest?.('dialog[open]'))return
  if(blockPanel){blockPanel.keydown(event);return}
  if(blocks.key(event))return
  if (!$('menu').hidden) {
    if (event.key === 'Tab') { closeMenu(); return }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); const { $from } = editor.state.selection; dismissedSlash = `${$from.start()}:${$from.parent.textBetween(0, $from.parentOffset, '\n')}`; closeMenu(); editor.commands.focus(); return }
    if (menuItems.length && ['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) { event.preventDefault(); event.stopPropagation(); if (event.key === 'Enter') menuItems[menuIndex].run(); else { menuIndex = (menuIndex + (event.key === 'ArrowDown' ? 1 : -1) + menuItems.length) % menuItems.length; highlightMenu() }; return }
  }
  if (event.ctrlKey || event.metaKey) {
    const key = event.key.toLowerCase()
    if (['s', 'o', 'n'].includes(key)) { event.preventDefault(); event.stopPropagation(); sendAction(key === 's' ? (event.shiftKey ? 'saveAs' : 'save') : key === 'o' ? 'open' : 'new') }
    if(!editor.isEditable)return
    if (key === 'k' && event.shiftKey && !event.altKey) { event.preventDefault(); event.stopPropagation(); linkMenu() }
    if (key === 'd' && document.activeElement === editor.view.dom) { event.preventDefault(); const { $from } = editor.state.selection; if ($from.depth > 0 && $from.parent.type.name !== 'pageTitle') editor.chain().insertContentAt($from.after(), $from.parent.toJSON()).run() }
  }
}, true)

function createEditor(content) {
  if (editor) editor.destroy()
  editor = new Editor({
    element: $('editor'), content,
    extensions: [TableOfContents,TextColor,Highlight,Root, PageTitle, RawBlock, Column, Columns, StarterKit.configure({ document: false, codeBlock: false, heading: { levels: [1, 2, 3, 4, 5, 6] }, link: { openOnClick: false, autolink: true, protocols: ['http', 'https', 'mailto'] }, dropcursor: false }),
      Placeholder.configure({ includeChildren: true, showOnlyCurrent: false, placeholder: ({ node }) => node.type.name === 'pageTitle' ? '無題' : node.type.name === 'detailsSummary' ? 'トグル' : node.type.name === 'paragraph' ? '「/」を入力してブロックを挿入' : '' }),
      TableKit.configure({ table: { resizable: true, allowTableNodeSelection: true } }), TaskList, TaskItem.configure({ nested: true }), Toggle.configure({ persist: true, openWithoutDelay: true, renderToggleButton: ({ element, isOpen }) => { element.setAttribute('aria-label', isOpen ? '折りたたむ' : '展開する'); element.setAttribute('aria-expanded', String(isOpen)) } }), ...blockExtensions, DetailsContent, NoteImage, NoteCode],
    editorProps: {
      handleDOMEvents:{copy:(view,event)=>copyEvent(view,event),cut:(view,event)=>copyEvent(view,event,true)},
      attributes: { 'aria-label': 'ページの本文', spellcheck: 'false' },
      handlePaste(view, event) { const files = [...(event.clipboardData?.files || [])]; if (files.length) { importFiles(files); return true } if (event.clipboardData?.types.includes('text/html')) { editor.commands.insertContent({type:'text', text:event.clipboardData.getData('text/plain') || ' '}); toast('貼り付けた内容はテキストとして取り込みました'); return true } return false },
      handleClick(view, pos, event) {
        const link=event.target.closest('a')
        if(!link||!(event.ctrlKey||event.metaKey))return false
        const href=link.getAttribute('href')||''
        event.preventDefault()
        if(/^#potion-heading-\d+$/.test(href)){
          const n=Number(href.slice(16))
          if(!n)view.dom.querySelector('.page-title')?.scrollIntoView({block:'start'})
          else {
            const target=outline(editor)[n-1]
            if(target)jump(editor,target)
            else toast('移動先の見出しがありません。')
          }
        }else if(href.startsWith('#potion-path-')){
          try{
            const path=decodeURIComponent(href.slice(13))
            renderMenu([{label:path,description:'元のExcelからの相対パスをコピー',symbol:'copy',
              run:()=>navigator.clipboard.writeText(path).then(()=>toast('パスをコピーしました')).catch(()=>toast('コピーできません。'))}],
              '元のExcelからの相対パス',event.clientX,event.clientY)
          }catch{toast('パスの形式を確認してください。')}
        }else if(/^(https?:|mailto:)/i.test(href))window.open(href,'_blank','noopener,noreferrer')
        return true
      },
      handleDrop(view, event) { if (dragBlock) return true; const files = [...(event.dataTransfer?.files || [])]; if (files.length) { const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos; importFiles(files, pos); return true } return false },
    },
    onUpdate() { if (!loading) { blocks.reset();revision++; updateStatus(); applyPageStyle(); updateOverlays(); window.dispatchEvent(new Event('potion-change')) } },
    onSelectionUpdate() { requestAnimationFrame(updateOverlays) },
    onFocus() { requestAnimationFrame(updateOverlays) },
    onBlur() { if (!document.activeElement?.closest('.popover')) $('bubble').hidden = true },
  })
  window.noteEditor = editor
}
window.Note = {
  imagesReady:()=>Promise.all([...editor.view.dom.querySelectorAll('.image-block,.mermaid-preview:not([hidden])')].map(dom=>imageJobs.get(dom))),
  setTabsEditable:(ids,value)=>{
    for(const id of ids){
      const target=id===activeTab?editor:tabEditors.get(id)?.editor
      target?.setEditable(value,false)
      if(id===activeTab&&!value){
        closeMenu();closeEmojiPicker();clearDrag();blocks.reset()
        $('bubble').hidden=$('table-tools').hidden=true
      }
    }
  },
  reloadBackground(id,page){
    const tab=tabEditors.get(id)
    if(!tab||id===activeTab||tab.editor.isEditable)throw Error('共有ページを再読み込みしてください。')
    const state=tab.editor.state,doc=state.schema.nodeFromJSON(page.document)
    doc.check()
    const next=state.constructor.create({doc,plugins:state.plugins})
    tab.editor.view.updateState(next)
    tab.assets=page.assets
    tab.savedJSON=JSON.stringify(doc.toJSON())
    tab.revision=0
  },
  reloadTab(id,payload,editable){
    if(id!==activeTab)throw Error('表示中のページを確認してください。')
    const scroll=$('scroll').scrollTop
    Note.load(payload)
    Note.setTabsEditable([id],editable)
    tabEditors.set(id,{editor,assets,revision,savedJSON,currentPath,warning,scroll})
    $('scroll').scrollTop=scroll
  },
  refreshOutline:()=>{updateStatus()},
  copy:(format='markdown',whole=false)=>copyContent(editor,format,whole),
  clipboardContent:whole=>clipboardContent(editor,whole),
  openTab(id, payload) {
    if(activeTab===id) return
    blocks.reset()
    if(payload) editor.schema.nodeFromJSON(payload.document||blank()).check()
    if(editor && retiredTabs.delete(activeTab)){editor.destroy();editor=null}
    if(editor && activeTab) {
      tabEditors.set(activeTab,{editor,assets,revision,savedJSON,currentPath,warning,scroll:$('scroll').scrollTop})
      editor.unmount(); editor=null
    } else if(editor) { editor.destroy(); editor=null }
    closeMenu();closeEmojiPicker();clearDrag();hovered=null; $('handles').hidden=true; generation++
    const tab=tabEditors.get(id)
    activeTab=id
    if(tab) {
      ({editor,assets,revision,savedJSON,currentPath,warning}=tab)
      editor.mount($('editor')); window.noteEditor=editor
      applyPageStyle(); updateStatus(); $('scroll').scrollTop=tab.scroll
    } else { Note.load(payload); tabEditors.set(id,{editor,assets,revision,savedJSON,currentPath,warning,scroll:0}) }
  },
  closeTab(id) { const tab=tabEditors.get(id); if(id===activeTab)retiredTabs.add(id);else if(tab)tab.editor.destroy();tabEditors.delete(id) },
  // 非表示のタブも、移動先の保存が確定してから履歴と画像を反映する。
  prepareAppend(id,nodes,media){
    const target=tabEditors.get(id),state=target.editor.state
    // 各タブのスキーマは別インスタンスなので、移動先のノードとして復元する。
    const local=nodes.map(node=>state.schema.nodeFromJSON(node.toJSON()))
    const next=state.apply(closeHistory(state.tr.insert(state.doc.content.size,local)))
    next.doc.check()
    if(next.doc.childCount!==state.doc.childCount+local.length||!local.every((node,i)=>next.doc.child(state.doc.childCount+i).eq(node)))
      throw Error('移動先にこのブロックを追加できません。')
    return ()=>{
      if(activeTab===id||tabEditors.get(id)!==target||target.editor.state.doc!==state.doc)
        throw Error('移動先が変わりました。元のブロックは残しています。')
      Object.assign(target.assets,media)
      target.editor.view.updateState(next)
      if(!target.editor.state.doc.eq(next.doc))throw Error('移動先のタブを更新できません。元のブロックは残しています。')
      target.savedJSON=JSON.stringify(next.doc.toJSON())
      target.revision++
    }
  },
  duplicateSnapshotFor(id){const target=id===activeTab?{assets}:tabEditors.get(id);return {...Note.snapshotFor(id),previews:Object.fromEntries(Object.entries(target.assets).filter(([key])=>key.startsWith('potion-file:')))}},
  snapshotFor(id) {
    const target=id===activeTab?{editor,assets}:tabEditors.get(id)
    const document=target.editor.getJSON(), used=new Set()
    const walk=node=>{if(node.type==='image'&&node.attrs.src.startsWith('potion-asset:'))used.add(node.attrs.src);for(const c of node.content||[])walk(c)}
    walk(document)
    return {document,assets:Object.fromEntries([...used].map(key=>[key,target.assets[key]])),composing:id===activeTab && target.editor.view.composing}
  },
  tabInfo(id) { const target=id===activeTab?editor:tabEditors.get(id)?.editor; return target?{title:target.state.doc.firstChild.textContent||'無題',icon:target.state.doc.attrs.icon||''}:{} },
  load(payload) {
    // 不正なページで、現在のEditorや履歴を破棄しない。
    if (editor) editor.schema.nodeFromJSON(payload.document || blank()).check()
    blocks.reset();loading = true; generation++; assets = {...(payload.assets||{}),...(payload.previews||{})}; warning = payload.warning || ''; currentPath = payload.path || ''; closeMenu(); hovered = null; $('handles').hidden = true
    try { createEditor(payload.document || blank()); editor.state.doc.check(); revision = 0; savedJSON = JSON.stringify(editor.getJSON());  applyPageStyle(); $('scroll').scrollTop = 0; loading = false; updateStatus();  }
    catch (error) { loading = false; $('notice').hidden = false; $('notice-text').textContent = '文書を表示できません。元のファイルは変更されていません。'; editor?.setEditable(false); throw error }
  },
  snapshot() { if (document.activeElement?.matches('.image-caption,.image-actions input')) document.activeElement.blur(); return JSON.stringify({ document: editor.getJSON(), assets, revision, dirty: dirtyState() }) },
  saved(rev, path, serialized) { currentPath = path; savedJSON = serialized; updateStatus(); toast(revision === rev ? '保存しました' : '保存後に新しい変更があります') },
  theme(serialized) { const colors = JSON.parse(serialized); document.body.classList.toggle('dark', colors.dark); for (const name of ['bg', 'fg', 'muted', 'panel', 'code', 'blue', 'selected']) document.body.style.setProperty('--' + name, colors[name]); document.body.style.fontFamily = JSON.stringify(colors.font) + ', sans-serif' },
  option(name, value) { setDocAttr(name, value) },
  addBlock() { editor.commands.focus(); if (editor.state.selection.$from.parent.type.name === 'pageTitle') editor.commands.setTextSelection(editor.state.doc.firstChild.nodeSize + 1); menuMode = 'insert'; menuQuery = ''; menuIndex = 0; const r = editor.view.coordsAtPos(editor.state.selection.from); showChoices(r.left, r.bottom + 6, true) },
  error(message) { toast(message) },
}
Note.load({ document: blank() })

const markdownParser = new MarkdownIt({html:false, linkify:false})
// HTMLは許可せず、変換器が検査・同梱した画像だけをブロックに戻す。
markdownParser.renderer.rules.image = (tokens, index, options, env) => {
  const token=tokens[index]
  const src=token.attrGet('src')
  const width=env.excelWidths?.[src]
  if(!/^potion-asset:[0-9a-f]{64}$/.test(src)||!Number.isInteger(width))return markdownParser.utils.escapeHtml('[画像: '+token.content+']')
  return '<img src="'+src+'" width="'+width+'" alt="'+markdownParser.utils.escapeHtml(token.content)+'">'
}
markdownParser.renderer.rules.excelCell = (tokens,index) =>
  tokens[index].content.split('<br>').map(line=>markdownParser.utils.escapeHtml(line)).join('<br>')
// HTMLは実行しない。コードフェンスとインラインコードの中は検査・置換の対象外。
window.Note.fromMarkdown = function(source, filename, warnings=new Set(), excelWidths) {
  const env={excelWidths}
  const tokens=markdownParser.parse(source,env)
  let inTable=false
  for(const token of tokens){
    if(token.type==='table_open')inTable=true
    if(token.type==='table_close')inTable=false
    if(token.type!=='inline')continue
    for(const part of token.children){
      if(part.type==='image'){
        const src=part.attrGet('src')
        if(excelWidths && Object.hasOwn(excelWidths,src))continue
        warnings.add('画像は取得せず、説明と参照先を文字として残します。')
        part.type='text'
        part.content='!['+part.content+']('+src+')'
      }else if(excelWidths && inTable && part.type==='text' && part.content.includes('<br>')){
        part.type='excelCell'
      }else if(part.type==='text'&&/<\/?[a-z][^>]*>|<!--|\]\(\s*(?:javascript|data|file|vbscript):/i.test(part.content)){
        warnings.add('HTMLや無効なリンクは実行せず、文字として残します。')
      }
    }
  }
  const html = markdownParser.renderer.render(tokens,markdownParser.options,env)
  const template = document.createElement('template'); template.innerHTML = html
  const container = template.content
  // Markdownでは画像を段落に包むが、本文では独立したブロックにする。
  for(const img of container.querySelectorAll('p > img:only-child')){
    if(img.parentNode.childNodes.length===1)img.parentNode.replaceWith(img)
  }
  for(const link of container.querySelectorAll('a')){
    const href=link.getAttribute('href')||''
    if(excelWidths&&/^#potion-(heading-\d{1,5}|path-[a-zA-Z0-9%._~-]{1,16384})$/.test(href))continue
    if(!/^(https?:\/\/|mailto:)/i.test(href)){
      warnings.add('相対リンクやページ内リンクは、リンク先を含めて文字として残します。')
      link.replaceWith('[',...link.childNodes,']('+href+')')
    }
  }
  // Markdownの参照定義は描画時に消える。脚注と未使用の定義も原文で残す。
  if(env.references){
    const lines=source.split(/\r\n?|\n/)
    for(const token of tokens){
      if(!token.map||token.level!==0)continue
      for(let i=token.map[0];i<token.map[1];i++)lines[i]=''
    }
    const definitions=lines.join('\n').trim()
    if(definitions){
      warnings.add('参照定義や脚注は末尾に文字として残します。')
      for(const line of definitions.split('\n')){
        if(!line)continue
        const paragraph=document.createElement('p')
        paragraph.textContent=line
        container.append(paragraph)
      }
    }
  }
  const title = container.firstElementChild?.tagName === 'H1' ? container.firstElementChild : null
  for(const link of title?.querySelectorAll('a')||[]){
    warnings.add('タイトル内のリンクはリンク先を含めて文字として残します。')
    link.replaceWith('[',...link.childNodes,']('+link.getAttribute('href')+')')
  }
  const titleText = title?.textContent || filename.replace(/\.md$/i, '')
  if (title) title.remove()
  const heading = document.createElement('h1'); heading.setAttribute('data-page-title',''); heading.textContent=titleText
  container.prepend(heading)
  // 同じスキーマだけを使う。現在開いているページと履歴には触れない。
  const result = PMDOMParser.fromSchema(editor.schema).parse(container).toJSON()
  if (result.content.length < 2) result.content.push({type:'paragraph'})
  function tasks(node) {
    if (node.type==='bulletList' && node.content?.every(item=> /^\[[ xX]\] /.test(item.content?.[0]?.content?.[0]?.text || ''))) {
      node.type='taskList'; for(const item of node.content) { item.type='taskItem'; const first=item.content[0].content[0]; item.attrs={checked:first.text[1].toLowerCase()==='x'}; first.text=first.text.slice(4); if(!first.text) item.content[0].content.shift() }
    }
    for(const child of node.content || []) tasks(child)
  }
  tasks(result); return result
}

window.Note.fromText=(text,name)=>({type:'doc',content:[{type:'pageTitle',content:[{type:'text',text:name||'取込ページ'}]},...text.split(/\r?\n/).map(line=>({type:'paragraph',...(line?{content:[{type:'text',text:line}]}:{})}))]})
