import {renderDiagram} from './diagrams.js'

// 同じ部品を複数追加するとき、既存の識別子と衝突しないようにする。
export function uniquePart(existing,code,kind){
  const declared=[...code.matchAll(/(?:participant|actor|class|as|requirement|functionalRequirement|performanceRequirement|interfaceRequirement|physicalRequirement|designConstraint|element|group|service|junction|curve|branch|subgraph)\s+(\w+)|(?:Person(?:_Ext)?|System(?:Db|Queue)?(?:_Ext)?|Container(?:Db)?|Component|Deployment_Node|System_Boundary)\((\w+)|^\s*(\w+)(?:\[|\s+\{)|[:,]\s*([am]\d+),/g)].map(m=>m[1]||m[2]||m[3]||m[4])
  for(const id of new Set(declared)){
    if(!new RegExp('\\b'+id+'\\b').test(existing))continue
    let n=2
    while(new RegExp('\\b'+id+n+'\\b').test(existing))n++
    code=code.replace(new RegExp('\\b'+id+'\\b','g'),id+n)
  }
  if(kind==='pie'||kind==='treemap-beta'){
    const label=code.match(/"([^"]+)"/)?.[1]
    if(label&&existing.includes('"'+label+'"')){
      let n=2
      while(existing.includes('"'+label+n+'"'))n++
      code=code.replace('"'+label+'"','"'+label+n+'"')
    }
  }
  if(kind==='packet-beta'){
    const end=Number([...existing.matchAll(/^\s*\d+-(\d+):/gm)].at(-1)?.[1])
    if(Number.isFinite(end))code=code.replace(/^\d+-\d+:/,(end+1)+'-'+(end+32)+':')
  }
  return code
}

// 行ごとの編集可能な範囲を記録し、未対応の構文・コメント・インデントを保持する。
function readRows(lines,kind){
  const rows=[]
  let commits=0,plots=0
  const ids=new Set()
  for(const line of lines){
    const id=line.trim().match(/^(?:participant|actor|class|service|element|\w*requirement)\s+([\w-]+)|^(\w+)\s*\{|^(?:Person\w*|System\w*|Container\w*|Component\w*)\((\w+),/i)
    if(id)ids.add(id[1]||id[2]||id[3])
  }
  lines.forEach((line,index)=>{
    const text=line.trim()
    if(!text||text.startsWith('%%')||text==='}'||text==='end')return
    const row={index,fields:[],title:'要素',keys:[],locked:false}
    const field=(name,match,n,type='text',options)=>{
      const span=match.indices[n]
      if(span)row.fields.push({name,start:span[0],end:span[1],value:match[n],type,options})
    }
    function match(title,re,names,keys){
      const m=re.exec(line)
      if(!m)return false
      row.title=title
      names.forEach((name,i)=>{
        if(!name)return
        if(name==='接続元'||name==='接続先')field(name,m,i+1,'text',[...ids])
        else field(name,m,i+1,['値','流量','満足度','X','Y','最小','最大'].includes(name)?'number':'text')
      })
      if(keys)row.keys=keys(m)
      return true
    }
    function cells(title,re,prefix,numeric=false){
      row.title=title
      let i=0
      for(const m of line.matchAll(re))field(prefix+(++i),m,1,numeric?'number':'text')
    }
    if(/^\s*pie(?:\s|$)/.test(line)){
      if(!match('タイトル',/^\s*pie(?:\s+showData)?\s+title\s+(.+)$/d,['タイトル']))return
      row.locked=true
    }else if(match('タイトル',/^\s*title\s+(.+)$/d,['タイトル'])||match('区分',/^\s*section\s+(.+)$/d,['区分名'],m=>['s:'+m[1]])){
      row.locked=true
    }else if(index===0||text===kind||text===kind?.replace('-beta',''))return
    else if(kind==='pie'){
      if(match('項目',/^\s*"([^"]*)"\s*:\s*([\d.]+)\s*(?:%%.*)?$/d,['項目名','値'],m=>['slice:'+m[1]]))row.slice=true
    }else if(kind==='sequenceDiagram'){
      match('参加者',/^\s*(?:participant|actor)\s+(\S+)\s+as\s+(.+)$/d,[null,'表示名'],m=>['p:'+m[1]])||
      match('メッセージ',/^\s*([\w]+)\s*(?:--?>>?|--?x|--?\))\s*[-+]?([\w]+)\s*:\s*(.*)$/d,['接続元','接続先','メッセージ'],m=>['m:'+m[1]+'>'+m[2]])||
      match('ノート',/^\s*Note\b.*?:\s*(.+)$/di,['内容'])
    }else if(kind==='classDiagram'||kind==='erDiagram'||kind==='stateDiagram-v2'){
      if(match('状態',/^\s*state\s+"([^"]*)"\s+as\s+(\w+)/d,['表示名'],m=>['n:'+m[2]])||
        match('定義',/^\s*(?:class\s+|state\s+)(\w+)\s*(?:\{|$)/d,['名前'],m=>['n:'+m[1]])||
        match('エンティティ',/^\s*(\w+)\s*\{\s*$/d,['名前'],m=>['n:'+m[1]])){
        row.rename=row.title!=='状態'
        row.locked=true
      }else if(match('関連',/^\s*([\w]+|\[\*\])\s+[<|o*.\-:>{}]+\s+([\w]+|\[\*\])(?:\s*:\s*(.*))?$/d,['接続元','接続先','ラベル'],m=>['e:'+m[1]+'>'+m[2]])){
        if(kind==='stateDiagram-v2')for(const cell of row.fields)cell.options=null
      }else match('属性',/^\s*(\S+)\s+(\S+)(?:\s+(.*))?$/d,['種類','名前','属性'])||match('メンバー',/^\s*(\S+)$/d,['内容'])
    }else if(kind==='gantt'){
      match('作業',/^\s*([^:]+?)\s*:\s*(?:\w+,\s*)*(\w+),\s*([^,]+),\s*([^,]+)$/d,['作業名','ID','開始','期間'],m=>['t:'+m[2]])||
      match('作業',/^\s*([^:]+?)\s*:\s*([^,]+),\s*([^,]+)$/d,['作業名','開始','期間'])
    }else if(kind==='journey'){
      match('行動',/^\s*([^:]+?)\s*:\s*(\d+)\s*:\s*(.+)$/d,['行動名','満足度','担当者'])
    }else if(kind==='gitGraph'){
      if(/^commit\b/.test(text)){
        if(!match('コミット',/^\s*commit.*?(?:id|tag):\s*"([^"]*)"/d,['表示名'])&&text==='commit'){
          row.title='コミット'
          row.fields.push({name:'表示名',value:'',start:line.length,end:line.length,prefix:' id: "',suffix:'"'})
        }
        row.keys=['c#'+(++commits)]
      }else if(match('ブランチ',/^\s*branch\s+(\S+)/d,['名前'],m=>['b:'+m[1]])){row.rename=true;row.locked=true}
      else match('操作',/^\s*(?:merge|checkout)\s+(\S+)/d,['ブランチ'])
    }else if(kind==='requirementDiagram'){
      if(match('定義',/^\s*(\w+)\s+(\w+)\s*\{/d,[null,'名前'],m=>[(m[1]==='element'?'element:':'requirement:')+m[2]])){
        row.rename=true;row.locked=true
      }else match('属性',/^\s*(\w+):\s*"?([^"]*)"?$/d,[null,text.split(':')[0]])||
        match('関連',/^\s*(\w+)\s+-\s+(\w+)\s+->\s+(\w+)$/d,['接続元','種類','接続先'],m=>['relation:'+m[1]+'->'+m[3]])
    }else if(kind?.startsWith('C4')){
      match('関係',/^\s*Rel\w*\((\w+),\s*(\w+),\s*"([^"]*)"/d,['接続元','接続先','ラベル'],m=>['rel:'+m[1]+'->'+m[2]])||
      match('部品',/^\s*\w+\((\w+),\s*"([^"]*)"(?:,\s*"([^"]*)")?/d,[null,'表示名','種類'],m=>['element:'+m[1],'boundary:'+m[1]])
    }else if(kind==='architecture-beta'){
      match('部品',/^\s*(group|service)\s+(\w+)\((\w+)\)\[([^\]]+)\]/d,[null,null,'アイコン','ラベル'],m=>[m[1]+':'+m[2]])||
      match('接続',/^\s*(\w+):[TBLR]\s*<?-->?\s*[TBLR]:(\w+)/d,['接続元','接続先'],m=>['edge:'+m[1]+'->'+m[2]])
    }else if(kind==='mindmap'){
      match('枝',/^\s*(\w+)[\[({]+(.+?)[\])}]+\s*$/d,[null,'ラベル'],m=>['n:'+m[1]])||
      match('枝',/^\s*(.+)$/d,['ラベル'],m=>['n:'+m[1]])
    }else if(kind==='timeline'){
      match('時点',/^\s*([^:]+?)\s*:\s*(.+)$/d,['時点','出来事'])
    }else if(kind==='quadrantChart'){
      match('座標',/^\s*([^:]+?)\s*:\s*\[([\d.]+),\s*([\d.]+)\]/d,['項目名','X','Y'],m=>['pt:'+m[1]])||
      match('四象限',/^\s*quadrant-(\d)\s+(.+)$/d,[null,'表示名'],m=>['q:'+m[1]])||
      match('軸',/^\s*([xy])-axis\s+(.+?)\s+-->\s+(.+)$/d,[null,'開始','終点'],m=>['ax:'+m[1],'ax:'+m[1]+'/end'])
    }else if(kind==='xychart-beta'){
      if(/^(bar|line)\s+\[/.test(text)){
        cells(text.startsWith('bar')?'棒グラフ':'折れ線',/(-?[\d.]+)/gd,'値',true)
        row.keys=['plot:'+(++plots)]
      }else if(/^x-axis\s+\[/.test(text)){
        cells('横軸',/[\[,]\s*([^,\]]+)/gd,'項目');row.keys=['x-axis']
      }else match('縦軸',/^\s*y-axis\s+"([^"]*)"\s+(-?[\d.]+)\s+-->\s+(-?[\d.]+)/d,['名前','最小','最大'],()=>['y-axis'])
    }else if(kind==='sankey-beta'){
      match('流量',/^\s*([^,]+),([^,]+),([\d.]+)$/d,['接続元','接続先','流量'],m=>['link:'+m[1]+'->'+m[2]])
    }else if(kind==='block-beta'||kind==='kanban'){
      for(const m of line.matchAll(/(\w+)\["?([^"\]]+)"?\]/gd)){
        row.title=kind==='kanban'?'カード':'ブロック'
        row.keys.push((kind==='kanban'?'n:':'block:')+m[1])
        field('表示名',m,2)
      }
      if(!row.fields.length)match('接続',/^\s*(\w+)\s*-->\s*(\w+)/d,['接続元','接続先'],m=>['edge:'+m[1]+'->'+m[2]])
    }else if(kind==='packet-beta'){
      match('フィールド',/^\s*(\d+)-(\d+):\s*"([^"]*)"/d,['開始','終点','表示名'],m=>['field:'+m[1]+'-'+m[2]])
    }else if(kind==='radar-beta'){
      if(text.startsWith('axis ')){
        row.title='軸'
        for(const m of line.matchAll(/(\w+)\["([^"]*)"\]/gd)){row.keys.push('axis:'+m[1]);field('名前',m,2)}
      }else if(match('系列',/^\s*curve\s+(\w+)\["([^"]*)"\]/d,[null,'系列名'],m=>['curve:'+m[1]]))cells('系列',/[{,]\s*(-?[\d.]+)/gd,'値',true)
    }else if(kind==='treemap-beta'){
      match('項目',/^\s*"([^"]+)"\s*:\s*([\d.]+)/d,['項目名','値'])||
        match('分類',/^\s*"([^"]+)"/d,['分類名'],m=>['node:'+m[1]])
    }
    if(!row.fields.length){
      row.fields.push({name:'コード',start:0,end:line.length,value:line})
    }
    if(line.endsWith('{'))row.locked=true
    rows.push(row)
  })
  return rows
}

export function editData({cards,inspector,make,el,status,source,kind,resize,fit,change}){
  const view=el('div','diagram-data-view'),grid=el('div','diagram-data-grid')
  const lines=source.split('\n'),pie=kind==='pie'
  let rows=[],selected=null,timer,ticket=0,initial=true
  view.tabIndex=0
  view.setAttribute('aria-label','図の要素を選択')
  cards.append(view,grid)

  function mark(){
    for(const node of cards.querySelectorAll('[data-row]'))node.classList.toggle('selected',Number(node.dataset.row)===selected)
  }
  function select(index,focus=false,field=0){
    selected=index
    mark()
    const row=rows.find(r=>r.index===index)
    inspector.replaceChildren(el('strong','',row?.title||'データの編集'))
    if(!row){
      inspector.append(el('p','','図をクリックして対応する行を選び、ダブルクリックで編集できます。'))
      if(pie)inspector.append(el('p','','表に「項目名」と「値」の2列を貼り付けられます。'))
      return
    }
    row.element.scrollIntoView({block:'nearest',inline:'nearest'})
    const edit=()=>{
      const input=row.inputs[field]||row.inputs[0]
      input.focus();input.select?.()
    }
    if(focus)edit()
    inspector.append(el('p','',row.fields.map(f=>f.value).join(' · ')),make('データを編集',edit))
    if(!row.locked){
      const up=make('上へ移動',()=>move(row,-1)),down=make('下へ移動',()=>move(row,1))
      up.disabled=!adjacent(row,-1);down.disabled=!adjacent(row,1)
      inspector.append(up,down,make('削除',()=>remove(row)))
      if(row.title==='座標')inspector.append(el('p','','図の上で点をドラッグして位置を変更できます。'))
      else if(!up.disabled||!down.disabled)inspector.append(el('p','','図の別の項目までドラッグして順番を変更できます。'))
    }
  }
  function adjacent(row,delta){
    const next=rows[rows.indexOf(row)+delta]
    if(!next||next.locked||row.locked||next.title!==row.title)return
    // 波括弧や入れ子の境界は移動しない。
    if(lines[next.index].search(/\S/)!==lines[row.index].search(/\S/)&&!pie)return
    if(lines.slice(Math.min(row.index,next.index)+1,Math.max(row.index,next.index)).some(l=>l.trim()&&!l.trim().startsWith('%%')))return
    return next
  }
  function move(row,delta){
    const next=adjacent(row,delta)
    if(!next)return
    const old=lines[row.index]
    lines[row.index]=lines[next.index];lines[next.index]=old
    commit(next.index)
  }
  function remove(row){
    if(!row||row.locked)return
    if(row.slice&&rows.filter(r=>r.slice).length===1){status.textContent='円グラフには1項目以上必要です。';return}
    lines.splice(row.index,1)
    commit(null)
  }
  function commit(index,focus=false){
    change(lines.join('\n'),true);build();select(index,focus);render()
  }
  function add(part){
    const index=lines.length
    lines.push(...part.split('\n'))
    commit(index,true)
  }
  function updateShares(){
    const slices=rows.filter(r=>r.slice),sum=slices.reduce((total,row)=>total+Number(row.inputs[1].value),0)
    for(const row of slices)row.output.textContent=(100*Number(row.inputs[1].value)/sum).toFixed(1)+'%'
  }
  function pasteData(e,row){
    const data=e.clipboardData.getData('text/plain')
    if(!data.includes('\t'))return
    e.preventDefault();e.stopPropagation()
    const pairs=data.trim().split(/\r?\n/).map(line=>line.split('\t').map(cell=>cell.trim()))
    if(pairs.some(([label,value,...rest])=>!label||label.includes('"')||rest.length||!/^\d+(?:\.\d{1,2})?$/.test(value)||!(Number(value)>0))){
      status.textContent='項目名と正の数値（小数点以下2桁まで）の2列を貼り付けてください。';return
    }
    const slices=rows.filter(r=>r.slice).slice(rows.filter(r=>r.slice).indexOf(row))
    for(const [i,[label,value]] of pairs.entries()){
      const line='  "'+label+'" : '+value
      if(slices[i])lines[slices[i].index]=line
      else lines.push(line)
    }
    commit(row.index)
  }
  function inputFor(row,f,i){
    const choices=f.options?.length&&f.options.includes(f.value)?f.options:null
    const input=el(choices?'select':'input')
    if(choices){for(const id of choices)input.append(el('option','',id))}
    else input.type=f.type||'text'
    input.setAttribute('aria-label',f.name)
    input.value=f.value
    if(input.type==='number'){
      input.step='any'
      if(row.slice){input.min='0.01';input.step='0.01'}
      if(f.name==='満足度'){input.min='1';input.max='5';input.step='1'}
      if(f.name==='X'||f.name==='Y'){input.min='0';input.max='1'}
    }
    if(row.slice){input.required=true;input.onpaste=e=>pasteData(e,row)}
    input.onfocus=()=>select(row.index,false,i)
    input.onkeydown=e=>{
      if(e.isComposing||e.keyCode===229)return
      if(e.key==='Enter'){
        e.preventDefault()
        const next=rows[rows.indexOf(row)+1]
        if(next)select(next.index,true,i)
        else view.focus({preventScroll:true})
      }
    }
    let first=true
    function update(){
      if(row.slice&&i===0)input.setCustomValidity(!input.value.trim()||input.value.includes('"')?'空欄と二重引用符は使用できません。':'')
      if(row.slice&&i===1)input.setCustomValidity(/^\d+(?:\.\d{1,2})?$/.test(input.value)?'':'正の数値を小数点以下2桁まで入力してください。')
      if(!input.checkValidity()||(input.type==='number'&&!input.value)){
        status.textContent='入力した値を確認してください。無効な値は図に反映されません。';return
      }
      if(row.rename){
        if(!/^[\w\u0080-\uffff]+$/.test(input.value)){input.value=f.value;status.textContent='名前には空白や記号を使用できません。';return}
        if(rows.some(r=>r!==row&&r.rename&&r.fields[0].value===input.value)){input.value=f.value;status.textContent='この名前はすでに使用されています。';return}
        const from=f.value
        for(const r of rows){
          if(r!==row&&!r.fields.some(cell=>['接続元','接続先','ブランチ'].includes(cell.name)))continue
          for(const cell of [...r.fields].reverse()){
            if(cell.value!==from||r!==row&&!['接続元','接続先','ブランチ'].includes(cell.name))continue
            lines[r.index]=lines[r.index].slice(0,cell.start)+input.value+lines[r.index].slice(cell.end)
          }
        }
        commit(row.index);return
      }
      // 入力中に隣のセルの位置がずれないよう、最初の行を末尾から置換する。
      let value=row.original
      for(let j=row.fields.length-1;j>=0;j--){
        const cell=row.fields[j]
        if(i===j)cell.value=input.value
        const replacement=cell.prefix&&cell.value?cell.prefix+cell.value+cell.suffix:cell.value
        value=value.slice(0,cell.start)+replacement+value.slice(cell.end)
      }
      lines[row.index]=value;change(lines.join('\n'),first);first=false
      if(row.slice)updateShares()
      render(150)
    }
    if(row.rename)input.onchange=update
    else input.oninput=update
    input.onblur=()=>{
      first=true
      if(!input.checkValidity()||input.type==='number'&&!input.value){input.setCustomValidity('');input.value=f.value}
    }
    return input
  }
  function build(){
    rows=readRows(lines,kind)
    const tools=el('div','diagram-grid-tools')
    tools.append(el('strong','',pie?'グラフのデータ':'要素の編集'))
    if(pie){
      const show=el('input'),label=el('label')
      show.type='checkbox';show.checked=/^\s*pie\s+showData\b/.test(lines[0])
      show.onchange=()=>{lines[0]=lines[0].replace(/^(\s*pie)(?:\s+showData)?/,'$1'+(show.checked?' showData':''));commit(null)}
      label.append(show,'値を表示')
      tools.append(label,make('項目を追加',()=>add(uniquePart(lines.join('\n'),'  "新しい項目" : 10','pie'))))
    }
    grid.replaceChildren(tools)
    for(const row of rows){
      row.element=el('div','diagram-statement');row.element.dataset.row=row.index
      row.original=lines[row.index];row.inputs=[]
      row.element.append(make(row.title+' '+(row.index+1),()=>select(row.index)))
      row.fields.forEach((f,i)=>{
        const label=el('label'),input=inputFor(row,f,i)
        row.inputs.push(input);label.append(el('span','',f.name),input);row.element.append(label)
      })
      if(row.slice){row.output=el('output');row.element.append(row.output)}
      if(!row.locked)row.element.append(make('要素を削除',()=>remove(row),'trash'))
      grid.append(row.element)
    }
    if(pie)updateShares()
  }
  function bindElements(){
    const byKey=new Map(),byText=new Map()
    for(const row of readRows(lines,kind)){
      for(const key of row.keys)byKey.set(key,row)
      for(const f of row.fields)if(f.value&&!byText.has(f.value))byText.set(f.value,row)
    }
    for(const node of view.querySelectorAll('[data-ast],[data-id],text')){
      const key=node.dataset.ast||node.dataset.id
      const text=node.textContent.trim()
      const row=byKey.get(key)||byText.get(text)||byText.get(text.split(': ').at(-1))
      if(!row)continue
      node.dataset.row=row.index
      const i=row.fields.findIndex(f=>f.value===text)
      if(i>=0)node.dataset.field=i
    }
    mark()
  }
  function render(delay=0){
    clearTimeout(timer)
    const id=++ticket
    timer=setTimeout(async()=>{
      try{
        const html=await renderDiagram(lines.join('\n'))
        if(id!==ticket)return
        view.innerHTML=html;bindElements()
        if(initial&&!cards.hidden)fit()
        else resize()
        initial=false;status.textContent=''
      }catch(error){
        if(id!==ticket)return
        view.replaceChildren(el('p','diagram-error',error.message))
        status.textContent='データまたはコードを確認してください。'
      }
    },delay)
  }
  function pick(e,edit){
    const target=e.target.closest('[data-row]')
    if(!target){select(null);return}
    select(Number(target.dataset.row),edit,Number(target.dataset.field)||0)
    if(!edit)view.focus({preventScroll:true})
  }
  // 表と同じ順番で描画される項目は、図上でも並べ替えられる。
  // 四象限図は座標自体をデータとして持つので、値を更新する。
  let dragged=false
  view.onpointerdown=e=>{
    dragged=false
    const target=e.target.closest('[data-row]')
    if(!target||e.button!==0)return
    const row=rows.find(r=>r.index===Number(target.dataset.row))
    if(!row||row.locked)return
    const point=row.title==='座標'?e.target.closest('.data-point'):null
    if(!point&&!adjacent(row,1)&&!adjacent(row,-1))return
    target.setPointerCapture(e.pointerId)
    const rects=point?[...view.querySelectorAll('.quadrant rect')].map(n=>n.getBoundingClientRect()):[]
    const left=Math.min(...rects.map(r=>r.left)),right=Math.max(...rects.map(r=>r.right))
    const top=Math.min(...rects.map(r=>r.top)),bottom=Math.max(...rects.map(r=>r.bottom))
    let dest=null
    view.onpointermove=event=>{
      if(!dragged&&Math.hypot(event.clientX-e.clientX,event.clientY-e.clientY)<5)return
      dragged=true
      if(point&&rects.length){
        const root=point.ownerSVGElement,box=root.viewBox.baseVal,screen=root.getBoundingClientRect()
        const dx=(event.clientX-e.clientX)*box.width/screen.width,dy=(event.clientY-e.clientY)*box.height/screen.height
        point.style.transform='translate('+dx+'px,'+dy+'px)'
        return
      }
      const under=document.elementFromPoint(event.clientX,event.clientY)?.closest('.diagram-data-view [data-row]')
      dest=rows.find(r=>r.index===Number(under?.dataset.row))
      if(dest&&dest!==row){
        const direction=dest.index>row.index?1:-1
        for(let r=row;r!==dest;r=adjacent(r,direction)){
          if(!adjacent(r,direction)){dest=null;break}
        }
      }
      selected=dest?.index??row.index;mark()
    }
    view.onpointerup=view.onpointercancel=event=>{
      view.onpointermove=view.onpointerup=view.onpointercancel=null
      if(point)point.style.transform=''
      if(!dragged||event.type==='pointercancel')return
      if(point&&rects.length){
        const coord=n=>Math.max(0,Math.min(1,n)).toFixed(2)
        const [x,y]=[coord((event.clientX-left)/(right-left)),coord((bottom-event.clientY)/(bottom-top))]
        const line=lines[row.index]
        lines[row.index]=line.replace(/\[[\d.]+,\s*[\d.]+\]/,'['+x+', '+y+']')
        commit(row.index)
      }else if(dest&&dest!==row){
        const positions=rows.filter(r=>r.index>=Math.min(row.index,dest.index)&&r.index<=Math.max(row.index,dest.index))
        if(row.index>dest.index)positions.reverse()
        const before=lines[row.index]
        for(let i=1;i<positions.length;i++)lines[positions[i-1].index]=lines[positions[i].index]
        lines[dest.index]=before
        commit(dest.index)
      }else select(row.index)
    }
  }
  view.onclick=e=>{if(!dragged)pick(e,false)}
  view.ondblclick=e=>pick(e,true)
  build();select(null);render()
  return {
    view,add,
    clearSelection(){if(selected===null)return false;select(null);return true},
    keydown(e){
      const row=rows.find(r=>r.index===selected)
      if(!row)return
      if(['Backspace','Delete'].includes(e.key)){e.preventDefault();remove(row)}
      if(e.key==='F2'){e.preventDefault();select(selected,true)}
      if(e.altKey&&['ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();move(row,e.key==='ArrowUp'?-1:1)}
    },
    dispose(){ticket++;clearTimeout(timer)}
  }
}
