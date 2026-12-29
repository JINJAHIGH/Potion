import {v6 as TableKit, v17 as closeHistory} from './vendor.js'
import {icon} from './icons.js'
import {colors} from './blocks.js'
import {isColor as hex, backgrounds, pickColor} from './colors.js'

const operations = {
  '':'計算なし', count:'件数', filled:'入力済み', empty:'空欄', unique:'一意の値',
  sum:'合計', average:'平均', min:'最小', max:'最大',
}
const marks = {bold:'太字', italic:'斜体', underline:'下線', strike:'取り消し線'}
const align = {left:'左揃え', center:'中央揃え', right:'右揃え'}
const numberFormat = new Intl.NumberFormat('ja-JP',{maximumFractionDigits:6})
const element = (name,cls,text) => {
  const dom = document.createElement(name)
  if(cls)dom.className=cls
  if(text)dom.textContent=text
  return dom
}
function cssColor(value) {
  if(hex(value))return value
  const rgb=value?.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/)
  if(rgb && rgb.slice(1).every(n=>Number(n)<=255))return '#'+rgb.slice(1).map(n=>Number(n).toString(16).padStart(2,'0')).join('')
  return null
}
export function cellStyle(a) {
  const style=[]
  if(hex(a.color))style.push('color:'+a.color)
  if(hex(a.backgroundColor))style.push('background-color:'+a.backgroundColor)
  if(Object.hasOwn(align,a.align))style.push('text-align:'+a.align)
  if(a.bold)style.push('font-weight:bold')
  if(a.italic)style.push('font-style:italic')
  if(a.underline||a.strike)style.push('text-decoration:'+[a.underline&&'underline',a.strike&&'line-through'].filter(Boolean).join(' '))
  return style.join(';')
}
function parseOperations(table) {
  try{
    const modes=JSON.parse(table.dataset.calculations)
    if(Array.isArray(modes)&&modes.length<=100&&modes.every(key=>typeof key==='string'&&Object.hasOwn(operations,key)))return modes
  }catch{}
  return null
}

// 結合セルの値は左上だけに対応。行をまたぐセルの下は空欄として次の列を探す。
export function cellGrid(rows) {
  const until=[], grid=[]
  let width=0
  for(const [r,row] of rows.entries()){
    let column=0
    const entries=[]
    for(const cell of row.content||[]){
      while(until[column]>r)column++
      entries.push({cell,column})
      const end=column+(cell.attrs?.colspan||1)
      if(cell.attrs?.rowspan>1)while(column<end)until[column++]=r+cell.attrs.rowspan
      column=end
    }
    grid.push(entries)
    width=Math.max(width,column)
  }
  return {grid,width}
}
export function cellText(node) {
  if(node.type==='hardBreak')return '\n'
  if(node.type==='text')return node.text
  return (node.content||[]).map(cellText).join(['tableCell','tableHeader'].includes(node.type)?'\n':'')
}
function numeric(text) {
  const normalized=text.normalize('NFKC').replace(/^[¥$]\s*|\s*円$/g,'')
  if(normalized.length>320||!/^[+-]?(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d*)?|\.\d+)%?$/.test(normalized))return null
  const n=Number(normalized.replace(/,/g,'').replace(/%$/,''))/(normalized.endsWith('%')?100:1)
  return Number.isFinite(n)?n:null
}
function aggregate(values, mode, total) {
  if(mode==='count')return total
  if(mode==='filled')return values.length
  if(mode==='empty')return total-values.length
  if(mode==='unique')return new Set(values).size
  const numbers=values.map(numeric).filter(n=>n!==null)
  if(!numbers.length)return mode==='sum'?0:null
  if(mode==='min')return numbers.reduce((a,b)=>Math.min(a,b))
  if(mode==='max')return numbers.reduce((a,b)=>Math.max(a,b))
  const sum=numbers.reduce((a,b)=>a+b,0)
  return mode==='average'?sum/numbers.length:sum
}
function summary(table) {
  const {grid,width}=cellGrid(table.toJSON().content||[])
  const first=grid[0]?.every(x=>x.cell.type==='tableHeader')?1:0
  const columns=Array.from({length:width},()=>[])
  const modes=table.attrs.calculations
  for(let r=first;r<grid.length;r++){
    for(const {cell,column} of grid[r]){
      if(!modes[column])continue
      const text=cellText(cell).trim()
      if(text)columns[column].push(text)
    }
  }
  return columns.map((values,i)=>{
    const mode=modes[i]
    if(!mode)return ''
    const n=aggregate(values, mode, grid.length-first)
    return operations[mode]+' '+(Number.isFinite(n)?numberFormat.format(n):'—')
  })
}
function setOperation(view,pos,column,key) {
  const node=view.state.doc.nodeAt(pos)
  if(column>=100||!view.editable||view.composing||node?.type.name!=='table'||!Object.hasOwn(operations,key))return
  const modes=[...(node.attrs.calculations||[])]
  while(modes.length<=column)modes.push('')
  modes[column]=key
  view.dispatch(closeHistory(writeOperations(view.state.tr,pos,modes)))
  view.focus()
}
function writeOperations(tr,pos,modes) {
  while(modes.length&&!modes.at(-1))modes.pop()
  return tr.setNodeAttribute(pos,'calculations',modes.length?modes:null)
}
function calculationSelect(value, title, change) {
  const select=element('select')
  select.setAttribute('aria-label',title)
  select.title=title
  for(const [mode,text] of Object.entries(operations))select.add(new Option(text,mode))
  select.value=value||''
  select.onchange=()=>change(select.value)
  return select
}

// 縦に結合したセルの下辺は、見えているいちばん下の行の境界になる。
function rowEdge({dom,view,contentDOM},event) {
  if(!view.editable||view.composing||(event.buttons&&event.type==='pointermove'))return
  const hit=event.target===dom?document.elementFromPoint(event.clientX,event.clientY):event.target
  const cell=hit?.closest('td,th')
  if(!cell||cell.closest('tbody')!==contentDOM)return
  const rect=cell.getBoundingClientRect()
  if(event.clientX-rect.left<6||rect.right-event.clientX<6)return
  const row=cell.parentElement.sectionRowIndex
  const index=Math.abs(event.clientY-rect.bottom)<=5?row+cell.rowSpan-1:
              Math.abs(event.clientY-rect.top)<=5?row-1:-1
  return contentDOM.rows[index]
}

function rowResize(tableView) {
  const {dom,view,table}=tableView
  const guide=element('div','row-resize-guide')
  guide.contentEditable='false'
  guide.hidden=true
  dom.append(guide)
  let drag=null
  function indicate(row){
    guide.hidden=!row
    dom.classList.toggle('row-edge',!!row)
    if(!row)return
    const rect=row.getBoundingClientRect(),scale=rect.height/row.offsetHeight||1
    guide.style.top=((rect.bottom-dom.getBoundingClientRect().top)/scale)+'px'
    guide.style.width=table.offsetWidth+'px'
  }
  function finish(commit){
    if(!drag)return
    const {id,preview,pos,doc,size}=drag
    drag=null
    window.removeEventListener('blur',cancel)
    if(dom.hasPointerCapture(id))dom.releasePointerCapture(id)
    preview.remove()
    dom.classList.remove('row-drag')
    dom.style.removeProperty('--row-height')
    indicate(null)
    if(commit&&size&&view.editable&&!view.composing&&view.state.doc===doc){
      view.dispatch(closeHistory(view.state.tr.setNodeAttribute(pos,'height',size)))
    }
  }
  function cancel(){finish(false)}
  dom.addEventListener('pointermove',event=>{
    if(!drag){indicate(rowEdge(tableView,event));return}
    if(event.pointerId!==drag.id)return
    const {row,start,y,scale}=drag
    drag.size=Math.max(24,Math.min(4096,Math.round(start+(event.clientY-y)/scale)))
    dom.style.setProperty('--row-height',drag.size+'px')
    indicate(row)
  })
  dom.addEventListener('pointerleave',()=>{if(!drag)indicate(null)})
  dom.addEventListener('pointerdown',event=>{
    if(event.button!==0||drag)return
    const row=rowEdge(tableView,event)
    if(!row)return
    const pos=view.posAtDOM(row,0)-1,doc=view.state.doc
    if(doc.nodeAt(pos)?.type.name!=='tableRow')return
    event.preventDefault()
    event.stopPropagation()
    const start=row.offsetHeight
    // ProseMirrorが編集対象として監視するtrは動かさず、ドラッグ中だけ外から高さを指定。
    const preview=element('style')
    preview.textContent='.row-drag>table>tbody>tr:nth-child('+(row.sectionRowIndex+1)+'){height:var(--row-height)!important}'
    dom.classList.add('row-drag')
    document.head.append(preview)
    drag={id:event.pointerId,row,preview,doc,pos,start,y:event.clientY,
          scale:row.getBoundingClientRect().height/start||1}
    dom.setPointerCapture(event.pointerId)
    window.addEventListener('blur',cancel)
    indicate(row)
  },true)
  dom.addEventListener('pointerup',e=>{if(e.pointerId===drag?.id)finish(true)})
  dom.addEventListener('pointercancel',cancel)
  dom.addEventListener('lostpointercapture',cancel)
  dom.addEventListener('dblclick',event=>{
    const row=rowEdge(tableView,event)
    if(!row)return
    const pos=view.posAtDOM(row,0)-1
    if(view.state.doc.nodeAt(pos)?.type.name!=='tableRow')return
    event.preventDefault()
    event.stopPropagation()
    view.dispatch(closeHistory(view.state.tr.setNodeAttribute(pos,'height',null)))
    indicate(null)
  },true)
  return cancel
}

// 集計行は表示用。編集可能な本文や表の行数には含めず、設定だけを保存する。
function withSummary(Base) {
  return class extends Base {
    constructor(node,minWidth,view,attrs){
      super(node,minWidth,view,attrs)
      this.view=view
      this.pending=element('div','table-calc-empty')
      this.pending.contentEditable='false'
      this.dom.append(this.pending)
      this.cancelResize=rowResize(this)
      this.refresh(node)
    }
    update(node){
      if(!super.update(node))return false
      this.refresh(node)
      return true
    }
    stopEvent(event){return !!this.table.tFoot?.contains(event.target)||this.pending.contains(event.target)}
    destroy(){this.cancelResize()}
    addPicker(cell,column,mode) {
      if(!this.view.editable||column>=100)return
      const select=calculationSelect(mode,(column+1)+'列目の計算',key=>{
        setOperation(this.view,this.view.posAtDOM(this.contentDOM,0)-1,column,key)
      })
      // 選択肢の一覧を本文の検索・読み取り結果に混ぜない。
      for(const option of select.options){
        option.label=option.text
        option.text=''
      }
      cell.append(select)
    }
    refresh(node){
      this.table.deleteTFoot()
      const modes=node.attrs.calculations
      this.pending.hidden=!!modes?.some(Boolean)||!this.view.editable
      if(!this.pending.hidden){
        // 未設定時もホバーで表が動かないよう、罫線を持たない小さな領域を用意する。
        // 表本体の行数・セル数には含めず、列幅は同じcolgroupに追随させる。
        const cols=[...this.colgroup.children]
        this.pending.style.gridTemplateColumns=cols.map(col=>col.style.width||'minmax(0,1fr)').join(' ')
        this.pending.style.width=this.table.style.width||'100%'
        this.pending.style.minWidth=this.table.style.minWidth
        if(this.pending.childElementCount!==Math.min(cols.length,100)){
          this.pending.replaceChildren()
          for(let i=0;i<Math.min(cols.length,100);i++){
            const item=element('div')
            this.addPicker(item,i)
            this.pending.append(item)
          }
        }
        return
      }
      this.pending.replaceChildren()
      if(!modes?.some(Boolean))return
      const foot=this.table.createTFoot(), row=foot.insertRow()
      foot.contentEditable='false'
      foot.className='table-summary'
      summary(node).forEach((text,column)=>{
        const cell=row.insertCell()
        const caption=element('span','',text)
        cell.append(caption)
        this.addPicker(cell,column,modes[column])
        if(!text)caption.dataset.placeholder='計算'
      })
    }
  }
}

export const Tables=TableKit.extend({
  addExtensions(){
    return this.parent().map(ext=>ext.name==='table'?ext.configure({View:withSummary(ext.options.View)}):ext)
  },
  addGlobalAttributes(){
    const attrs={
      color:{default:null,parseHTML:e=>cssColor(e.dataset.color||e.style.color),renderHTML:a=>({style:cellStyle(a)})},
      backgroundColor:{default:null,parseHTML:e=>cssColor(e.dataset.backgroundColor||e.style.backgroundColor),renderHTML:()=>({})},
      bold:{default:false,parseHTML:e=>e.hasAttribute('data-cell-bold')||e.style.fontWeight==='bold'||Number(e.style.fontWeight)>=600,renderHTML:()=>({})},
      italic:{default:false,parseHTML:e=>e.hasAttribute('data-cell-italic')||e.style.fontStyle==='italic',renderHTML:()=>({})},
      underline:{default:false,parseHTML:e=>e.hasAttribute('data-cell-underline')||e.style.textDecoration.includes('underline'),renderHTML:()=>({})},
      strike:{default:false,parseHTML:e=>e.hasAttribute('data-cell-strike')||e.style.textDecoration.includes('line-through'),renderHTML:()=>({})},
    }
    return [
      {types:['tableCell','tableHeader'],attributes:attrs},
      {types:['tableRow'],attributes:{height:{
        default:null,
        parseHTML:e=>{
          const height=parseInt(e.style.height,10)
          return height>0&&height<=4096?height:null
        },
        renderHTML:a=>a.height?{style:'height:'+a.height+'px'}:{},
      }}},
      {types:['table'],attributes:{calculations:{default:null,parseHTML:parseOperations,
        renderHTML:a=>a.calculations?{'data-calculations':JSON.stringify(a.calculations)}:{}}}},
    ]
  }
}).configure({table:{resizable:true,allowTableNodeSelection:true}})


function selectedCells(state) {
  const {selection}=state
  const cursor=selection.$headCell||selection.$from
  let depth=cursor.depth
  while(depth && cursor.node(depth).type.name!=='table')depth--
  if(!depth)return
  const table=cursor.node(depth), pos=cursor.before(depth)
  const cells=[]
  if(selection.forEachCell)selection.forEachCell((node,at)=>cells.push({node,at}))
  else {
    const node=cursor.node(depth+2)
    if(!node)return
    cells.push({node,at:cursor.before(depth+2)})
  }
  if(!cells.length)return
  const indices=new Set(cells.map(c=>c.at))
  const until=[]
  let start=Infinity,end=0,column=0,headerRow=true,headerColumn=true
  table.forEach((row,rowOffset,r)=>{
    let i=0
    row.forEach((cell,offset)=>{
      while(until[i]>r)i++
      const at=pos+rowOffset+offset+2, next=i+cell.attrs.colspan
      if(!r&&cell.type.name!=='tableHeader')headerRow=false
      if(!i&&cell.type.name!=='tableHeader')headerColumn=false
      if(indices.has(at)){
        start=Math.min(start,i)
        end=Math.max(end,next)
        if(!selection.$headCell||selection.$headCell.pos===at)column=i
      }
      if(cell.attrs.rowspan>1)while(i<next)until[i++]=r+cell.attrs.rowspan
      i=next
    })
  })
  return {cells,table,pos,start,end,column,headerRow,headerColumn}
}
function formatCells(editor,cells,attrs) {
  if(editor.isDestroyed||!editor.isEditable||editor.view.composing||cells.some(c=>editor.state.doc.nodeAt(c.at)!==c.node))return
  const {tr}=editor.state
  for(const {node,at} of cells)for(const [key,value] of Object.entries(attrs)){
    if(node.attrs[key]!==value)tr.setNodeAttribute(at,key,value)
  }
  if(tr.docChanged)editor.view.dispatch(closeHistory(tr))
  editor.view.focus()
}
function changeColumns(editor,{table,pos,start,end},action){
  editor.chain().focus()[action]().command(({tr})=>{
    const modes=table.attrs.calculations?.slice()
    if(!modes||tr.doc.nodeAt(pos)?.type.name!=='table')return true
    if(action==='deleteColumn')modes.splice(start,end-start)
    else modes.splice(action==='addColumnAfter'?end:start,0,'')
    writeOperations(tr,pos,modes)
    return true
  }).run()
}
function button(text,title,run,pressed) {
  const button=element('button')
  button.type='button'
  button.title=title
  button.setAttribute('aria-label',title)
  if(typeof text==='string')button.textContent=text
  else button.append(text)
  if(pressed!=null)button.setAttribute('aria-pressed',String(pressed))
  button.onmousedown=e=>e.preventDefault()
  button.onclick=run
  return button
}
function formatMenu(panel,editor,cells){
  const setting=(key,value)=>formatCells(editor,cells,{[key]:value})
  const row=element('div','cell-style-line')
  for(const [key,name] of Object.entries(marks)){
    const set=cells.every(({node})=>node.attrs[key])
    row.append(button(icon(key),name,()=>setting(key,!set),set))
  }
  row.append(element('i'))
  for(const [key,name] of Object.entries(align)){
    const set=cells.every(({node})=>node.attrs.align===key)
    row.append(button(name[0],name,()=>setting('align',key),set))
  }
  panel.append(row)
  for(const [key,label] of [['color','文字色'],['backgroundColor','塗りつぶし']]){
    const heading=element('div','cell-heading',label)
    const initial=cells[0].node.attrs[key]||(key==='color'?'#37352f':'#fff2a8')
    const picker=button('カスタム','カスタム'+label,()=>pickColor(label,initial,value=>setting(key,value)))
    picker.className='cell-picker'
    picker.style.setProperty('--current',initial)
    heading.append(picker)
    panel.append(heading)
    const line=element('div','cell-palette')
    colors.forEach(([name,color],i)=>{
      const value=key==='color'?color:backgrounds[i]
      const b=button('',label+'・'+name,()=>setting(key,value),cells.every(c=>c.node.attrs[key]===value))
      if(value)b.style.setProperty('--cell-ink',value)
      else b.textContent='×'
      line.append(b)
    })
    panel.append(line)
  }
  panel.append(button('セルの書式をクリア','セルの書式をクリア',()=>formatCells(editor,cells,
    {align:null,color:null,backgroundColor:null,bold:false,italic:false,underline:false,strike:false})))
}
function popup(tools,anchor,build){
  const previous=tools.querySelector('.table-popup')
  previous?.remove()
  for(const b of tools.querySelectorAll('[aria-expanded]'))b.setAttribute('aria-expanded','false')
  if(previous?.dataset.owner===anchor.title)return
  const panel=element('div','table-popup')
  panel.dataset.owner=anchor.title
  anchor.setAttribute('aria-expanded','true')
  build(panel)
  tools.append(panel)
  const r=anchor.getBoundingClientRect(),box=panel.getBoundingClientRect(),root=tools.getBoundingClientRect()
  panel.style.left=Math.max(8-root.left,Math.min(r.left-root.left,innerWidth-root.left-box.width-10))+'px'
  if(root.bottom+box.height>innerHeight-12 && root.top>box.height+50)panel.style.bottom='calc(100% + 6px)'
  else panel.style.top='calc(100% + 6px)'
}
export function showTableTools(editor,tools,place){
  const info=selectedCells(editor.state)
  if(!info)return
  const {cells,table,pos,column,headerRow,headerColumn}=info
  const wrapper=editor.view.nodeDOM(pos)
  if(!wrapper)return
  const rect=wrapper.getBoundingClientRect()
  if(rect.bottom<65||rect.top>innerHeight)return
  const run=action=>()=>{
    if(['addColumnAfter','addColumnBefore','deleteColumn'].includes(action))changeColumns(editor,info,action)
    else editor.chain().focus()[action]().run()
  }
  function dropdown(label,build){
    const b=button(label,label,()=>popup(tools,b,build))
    b.append(icon('down'))
    b.setAttribute('aria-expanded','false')
    tools.append(b)
  }
  tools.setAttribute('role','toolbar')
  tools.setAttribute('aria-label','表の編集')
  const addColumn=(label,action,first,title=label)=>{
    const b=button(label,title,run(action))
    if(first<100&&table.attrs.calculations?.[99]){
      b.disabled=true
      b.title='100列目の計算を解除してから追加してください'
    }
    return b
  }
  tools.replaceChildren(button(icon('table'),'表全体を選択',()=>editor.chain().focus().setNodeSelection(pos).run()),
    element('i'),button('行＋','下に行を追加',run('addRowAfter')),addColumn('列＋','addColumnAfter',info.end,'右に列を追加'),element('i'))
  const split=cells.length===1&&(cells[0].node.attrs.rowspan>1||cells[0].node.attrs.colspan>1)
  const merge=button(split?'分割':'結合',split?'セルを分割':'セルを結合',run(split?'splitCell':'mergeCells'))
  if(!split&&(cells.length<2||!editor.can().mergeCells())){
    merge.disabled=true
    merge.title='結合したい範囲を縦または横にドラッグしてください'
  }
  tools.append(merge)
  dropdown('見出し',panel=>{
    for(const [action,label,enabled] of [['toggleHeaderRow','見出し行',headerRow],['toggleHeaderColumn','見出し列',headerColumn]]){
      const b=button(label,label,run(action),enabled)
      b.append(element('span','table-switch'))
      panel.append(b)
    }
  })
  dropdown('セル書式',panel=>formatMenu(panel,editor,cells))
  const modes=table.attrs.calculations,mode=modes?.[column]
  const calc=calculationSelect(mode,'列の計算',key=>setOperation(editor.view,pos,column,key))
  calc.disabled=column>=100
  if(calc.disabled)calc.title='計算は100列目まで設定できます'
  calc.options[0].text='計算'
  if(mode)calc.options[0].text='計算なし'
  tools.append(calc,element('i'))
  const more=button(icon('more'),'行・列の操作',()=>popup(tools,more,panel=>{
    for(const [label,action] of [['上に行を追加','addRowBefore'],['左に列を追加','addColumnBefore'],['行を削除','deleteRow'],['列を削除','deleteColumn'],['表を削除','deleteTable']]){
      const b=action==='addColumnBefore'?addColumn(label,action,info.start):button(label,label,run(action))
      if(action==='deleteTable')b.className='danger'
      panel.append(b)
    }
  }))
  more.setAttribute('aria-expanded','false')
  tools.append(more)
  const top=document.getElementById('scroll').getBoundingClientRect().top
  place(tools,rect.left,Math.max(top+44,rect.top),true)
}
document.addEventListener('pointerdown',e=>{
  if(e.target.closest('#table-tools'))return
  document.querySelector('#table-tools .table-popup')?.remove()
  document.querySelector('#table-tools [aria-expanded=true]')?.setAttribute('aria-expanded','false')
},true)
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&document.querySelector('#table-tools .table-popup')){
    e.preventDefault()
    document.querySelector('#table-tools .table-popup').remove()
    document.querySelector('#table-tools [aria-expanded=true]')?.setAttribute('aria-expanded','false')
    window.noteEditor?.view.focus()
  }
})
