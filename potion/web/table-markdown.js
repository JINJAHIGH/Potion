// HTML全般を有効にせず、結合・書式を持つ表だけを不活性なtemplate上で検査する。
const tags = new Set('TABLE THEAD TBODY TFOOT TR TH TD P BR STRONG EM U DEL S CODE SPAN MARK A'.split(' '))
const safeStyle = /^(?:(?:color|background-color):#[a-f0-9]{6}|text-align:(?:left|right|center|justify)|font-weight:bold|font-style:italic|text-decoration:(?:underline|line-through|underline line-through)|(?:width|height|padding):\d{1,5}px|border:1px solid #999|vertical-align:top|border-collapse:collapse)$/i

function safeTable(source) {
  const template = document.createElement('template')
  template.innerHTML = source
  const table = template.content.firstElementChild
  if(table?.tagName!=='TABLE' || template.content.childNodes.length!==1 || !table.rows.length || table.rows.length>9500)return null
  let count=0
  for(const node of [table,...table.querySelectorAll('*')]){
    if(!tags.has(node.tagName) || node.tagName==='TABLE' && node!==table || ++count>30000)return null
    for(const {name,value} of [...node.attributes]){
      if(name==='style'){
        const rules=value.split(';').map(s=>s.trim().replace(/\s*:\s*/,':')).filter(Boolean)
        if(!rules.every(s=>safeStyle.test(s)))return null
        node.setAttribute('style',rules.join(';'))
        // セル自身の強調は文字のマークとして二重に取り込まない。
        if(node.matches('th,td')){
          if(node.style.fontWeight==='bold')node.dataset.cellBold=''
          if(node.style.fontStyle==='italic')node.dataset.cellItalic=''
          if(node.style.textDecoration.includes('underline'))node.dataset.cellUnderline=''
          if(node.style.textDecoration.includes('line-through'))node.dataset.cellStrike=''
          node.style.fontWeight=node.style.fontStyle=node.style.textDecoration=''
        }
        if(node.matches('span,mark')){
          const prefix=node.tagName==='MARK'?'background-color:':'color:'
          const color=rules.find(s=>s.startsWith(prefix))?.slice(prefix.length)
          if(color)node.dataset.color=color
        }
      }else if(name==='href' && node.tagName==='A'){
        if(!/^(?:https?:\/\/|mailto:|#potion-(?:heading-\d+|path-[a-zA-Z0-9%._~-]+)$)/i.test(value))return null
      }else if((name==='colspan'||name==='rowspan') && node.matches('th,td')){
        if(!/^[1-9]\d{0,3}$/.test(value) || Number(value)>(name==='colspan'?100:table.rows.length))return null
      }else if(name==='colwidth' && node.matches('td,th')){
        const widths=value.split(',')
        if(widths.length!==node.colSpan||widths.some(n=>!/^\d{1,4}$/.test(n)||Number(n)>4096))return null
      }else if(name==='data-calculations' && node===table){
        if(value.length>1500)return null
        try{
          const modes=JSON.parse(value)
          if(!Array.isArray(modes)||modes.length>100||!modes.every(x=>typeof x==='string'&&/^(?:count|filled|empty|unique|sum|average|min|max)?$/.test(x)))return null
        }catch{return null}
      }else return null
    }
  }
  if(table.dataset.calculations)table.tFoot?.remove()
  const until=[]
  let slots=0
  for(const row of table.rows){
    let col=0
    for(const cell of row.cells){
      while(until[col]>row.rowIndex)col++
      const end=col+cell.colSpan
      if(end>100||row.rowIndex+cell.rowSpan>table.rows.length)return null
      while(col<end){
        if(until[col]>row.rowIndex)return null
        until[col++]=row.rowIndex+cell.rowSpan
      }
    }
    if((slots+=until.length)>30000)return null
  }
  if(!until.length || until.length*table.rows.length>30000)return null
  return table.outerHTML
}

export function installTableMarkdown(parser){
  parser.block.ruler.before('paragraph','potionTable',(state,start,end,silent)=>{
    const begin=state.bMarks[start]+state.tShift[start]
    if(state.sCount[start]-state.blkIndent>=4||!/^<table(?:\s|>)/i.test(state.src.slice(begin,begin+8)))return false
    let last=start
    while(last<end && !state.isEmpty(last)){
      if(/<\/table>\s*$/i.test(state.src.slice(state.bMarks[last],state.eMarks[last])))break
      last++
    }
    if(last>=end||state.isEmpty(last))return false
    const html=safeTable(state.src.slice(begin,state.eMarks[last]).trim())
    if(!html)return false
    if(!silent){
      const token=state.push('potionTable','table',0)
      token.content=html
      token.map=[start,last+1]
      state.line=last+1
    }
    return true
  })
  parser.renderer.rules.potionTable=(tokens,i)=>tokens[i].content
}
