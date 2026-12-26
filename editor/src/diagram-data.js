import {diagramCatalog} from './diagram-catalog.js'
import {diagramLines,readRows,relations,serializeField} from './diagram-fields.js'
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


// 先頭に置く追加ボタン。ほかの部品は左のパレットから選べる。
const toolsByKind={
  sequenceDiagram:['参加者','アクター'],classDiagram:['クラス'],erDiagram:['エンティティ'],
  'stateDiagram-v2':['状態'],requirementDiagram:['要件','機能要件'],
  C4Context:['利用者','システム'],C4Container:['コンテナ','DB'],C4Component:['コンポーネント'],
  C4Deployment:['配置ノード'],C4Dynamic:['コンテナ'],'architecture-beta':['サーバー','データベース'],
  gantt:['タスク','セクション'],journey:['行動・満足度','セクション'],gitGraph:['コミット','ブランチ'],
  pie:['項目'],mindmap:['枝','子の枝'],timeline:['時点','区分'],quadrantChart:['項目'],
  'xychart-beta':['棒グラフ','折線'],'sankey-beta':['流量'],'block-beta':['部品'],
  'packet-beta':['フィールド'],kanban:['カード','列'],'radar-beta':['系列'],'treemap-beta':['項目','分類']
}
const extraParts={'コンテナ':'Container(service2, "サービス", "Python")','サーバー':'service node2(server)[Service]','データベース':'service node2(database)[Database]'}
function connection(kind,type,from,to){
  if(kind==='sequenceDiagram')return from+type+to+': メッセージ'
  if(kind.startsWith('C4'))return 'Rel('+from+', '+to+', "関係")'
  if(kind==='requirementDiagram')return serializeField(kind,{name:'接続元',value:from})+' - '+type+' -> '+serializeField(kind,{name:'接続先',value:to})
  if(kind==='architecture-beta')return from+':R '+type+' L:'+to
  const label=kind==='erDiagram'?' : 関連':kind==='stateDiagram-v2'?': 遷移':''
  return [from,type,to].join(' ')+label
}

export function editData({cards,inspector,make,el,status,source,kind,resize,fit,change}){
  const view=el('div','diagram-data-view'),grid=el('div','diagram-data-grid'),bar=el('div','diagram-data-toolbar')
  const lines=diagramLines(source,kind),pie=kind==='pie',graph=relations[kind]
  const templates=new Map(diagramCatalog.find(item=>item[0]===kind)?.[3])
  const tooltip=el('div','diagram-data-tooltip')
  tooltip.hidden=true;tooltip.setAttribute('role','tooltip')
  const connect=make('線でつなぐ',()=>startConnection(!connecting))
  const lineType=el('select')
  lineType.setAttribute('aria-label','接続の種類')
  const chosen=new Set()
  let rows=[],selected=null,timer,ticket=0,initial=true,connecting=false,firstNode,dragged=false
  view.tabIndex=0;view.setAttribute('aria-label','図の要素を選択')
  cards.append(bar,view,grid,tooltip)
  const selectedRow=()=>rows.find(r=>r.index===selected)
  const currentCode=()=>lines.join('\n')
  const rowOf=node=>rows.find(r=>r.index===Number(node?.closest('[data-row]')?.dataset.row))
  const rowName=row=>row.fields[row.primary].value||row.title
  function mark(){
    for(const node of cards.querySelectorAll('[data-row]'))node.classList.toggle('selected',chosen.has(Number(node.dataset.row)))
  }
  function paintSelection(){
    mark()
    inspector.replaceChildren()
    if(chosen.size>1){
      inspector.append(el('strong','diagram-selection-count',chosen.size+' 個の要素'),make('選択を解除',()=>select(null)),make('選択した要素を削除',()=>remove()))
      return
    }
    const row=selectedRow()
    if(!row){
      inspector.append(el('strong','','図の編集'),el('p','','ダブルクリックで名前を編集できます。余白をドラッグすると複数の要素を選択できます。'))
      if(pie)inspector.append(el('p','','表に「項目名」と「値」の2列を貼り付けられます。'))
      if(graph)inspector.append(el('p','','「線でつなぐ」を選び、接続元と接続先を順にクリックします。'))
      return
    }
    row.element.scrollIntoView({block:'nearest',inline:'nearest'})
    inspector.append(el('strong','',row.title),el('p','',rowName(row)),make('データを編集',()=>focusField(row)))
    if(row.node&&graph)inspector.append(make('ここからつなぐ',()=>startConnection(true,row)))
    if(row.title==='クラス'||row.title==='エンティティ'){
      inspector.append(make('属性を追加',()=>member(row,row.title==='クラス'?'+String field':'string field')))
      if(row.title==='クラス')inspector.append(make('メソッドを追加',()=>member(row,'+method()')))
    }
    if(row.bits){
      const size=el('input')
      size.type='number';size.min='1';size.max='65536';size.value=row.bits;size.setAttribute('aria-label','ビット数')
      size.onchange=()=>{if(size.checkValidity()&&size.value){row.bits=Number(size.value);repack();commit(row.index)}}
      inspector.append(el('label','','ビット数'),size)
    }
    if(row.container==='indent'||row.title==='カード'||kind==='treemap-beta'){
      const parents=rows.filter(r=>r.container==='indent'&&(r.index<row.index||r.index>row.end))
      if(!row.locked&&parents.length){
        const parent=el('select');parent.setAttribute('aria-label','移動先')
        const dummy=el('option','','移動先を選択');dummy.disabled=true;dummy.selected=true;parent.append(dummy)
        for(const target of parents){
          if(kind!=='mindmap'&&target.indent>=row.indent)continue
          const option=el('option','',rowName(target));option.value=target.index;parent.append(option)
        }
        parent.onchange=()=>reparent(row,rows.find(r=>r.index===Number(parent.value)))
        if(parent.options.length>1)inspector.append(parent)
      }
    }
    if(row.title==='座標')inspector.append(el('p','','図の上で点をドラッグして位置を変更できます。'))
    if(!row.locked){
      const up=make('上へ移動',()=>move(row,adjacent(row,-1))),down=make('下へ移動',()=>move(row,adjacent(row,1)))
      up.disabled=!adjacent(row,-1);down.disabled=!adjacent(row,1)
      if(!up.disabled||!down.disabled)inspector.append(up,down)
      inspector.append(make('削除',()=>remove(row)))
    }
  }
  function focusField(row,field=row.primary){
    const input=row.inputs[field]||row.inputs[0]
    input.focus()
    if(input.type==='text')input.select()
  }
  function select(index,focus=false,field){
    selected=index;chosen.clear()
    if(index!==null)chosen.add(index)
    paintSelection()
    if(focus&&selectedRow())focusField(selectedRow(),field)
  }
  function commit(index,focus=false){
    change(currentCode(),true);build();select(index,focus);render()
  }
  function startConnection(value,row=null){
    connecting=value;firstNode=row
    connect.setAttribute('aria-pressed',String(value))
    view.classList.toggle('drawing',value)
    status.textContent=!value?'':row?'接続先を選んでください。':'接続元を選んでください。'
    select(row?.index??null)
  }
  function link(row){
    if(!row?.node){status.textContent='図の中の接続できる部品を選んでください。';return}
    if(!firstNode){startConnection(true,row);return}
    if(row===firstNode&&kind!=='sequenceDiagram'){status.textContent='別の部品を選んでください。';return}
    const code=connection(kind,lineType.value,firstNode.id,row.id)
    startConnection(false)
    insert(code,lines.length,false)
  }
  function insert(code,at=lines.length,focus=true){
    const block=code.split('\n')
    lines.splice(at,0,...block)
    commit(at,focus)
  }
  function member(row,text){
    if(!row.container){
      lines[row.index]+=' {'
      lines.splice(row.index+1,0,' '.repeat(row.indent)+'}')
    }
    insert(' '.repeat(row.indent+2)+text,row.container?row.end:row.index+1)
  }
  function add(part){
    const row=selectedRow(),nodes=rows.filter(r=>r.node)
    const unique=(base)=>{let i=1;while(currentCode().includes(base+i))i++;return base+i}
    if(connecting)startConnection(false)
    if(kind==='mindmap'){
      const parent=part.trim()==='詳細'?(row?.container?row:rows.at(-1)):rows[0]
      if(parent)return insert(' '.repeat(parent.indent+2)+unique('項目'),parent.end+1)
    }
    if(kind==='kanban'||kind==='treemap-beta'){
      const child=kind==='kanban'?part.trim().startsWith('task'):part.includes(':')
      if(child){
        const parent=rows.filter(r=>r.container==='indent'&&(selected===null||r.index<=selected)).at(-1)
        if(parent)return insert(' '.repeat(parent.indent+2)+part.trim(),parent.end+1)
      }else if(kind==='treemap-beta')part+='\n  "'+unique('項目')+'": 10'
    }
    if(kind==='gantt'){
      const last=rows.filter(r=>r.task).at(-1)?.task
      if(part.startsWith('section '))part+='\n作業 :'+unique('a')+', 2026-01-01, 2d'
      part=part.replace(/after a2/,last?'after '+last:'2026-01-01')
    }
    if(kind==='journey'&&part.startsWith('section '))part+='\n  新しい行動: 4: 利用者'
    if(kind==='timeline'&&part.startsWith('section '))part+='\n時点 : 出来事'
    if(kind==='sequenceDiagram'&&/^(participant|actor)\s/.test(part)){
      const last=nodes.at(-1)
      return insert('  '+part,last?last.index+1:1)
    }
    if(kind==='gitGraph'&&/^(merge|checkout)\s/.test(part)){
      const target=row?.title==='ブランチ'?row:rows.filter(r=>r.title==='ブランチ').at(-1)
      if(!target){status.textContent='先にブランチを追加してください。';return}
      part=part.replace(/feature$/,serializeField(kind,{name:'ブランチ',value:rowName(target)}))
    }
    if(kind==='architecture-beta'&&part.startsWith('service ')){
      const group=(row?.title==='グループ'?row:rows.find(r=>r.title==='グループ'))?.id
      part=part.replace(/ in api$/,'')+(group?' in '+group:'')
    }
    if(kind==='quadrantChart')part=part.replace(/^New:/,unique('項目')+':')
    if(['xychart-beta','radar-beta'].includes(kind)){
      const count=rows.find(r=>['横軸','軸'].includes(r.title))?.fields.length
      if(count)part=part.replace(/(?:\d+,\s*)+\d+/,Array.from({length:count},(_,i)=>20+i%4*15).join(', '))
    }
    if(graph){
      const candidate=readRows(['',part.split('\n')[0]],kind)[0]
      if(candidate?.edge){
        const from=nodes.find(n=>n.id===candidate.fields.find(f=>f.name==='接続元')?.value)||nodes[0]
        const to=nodes.find(n=>n.id===candidate.fields.find(f=>f.name==='接続先')?.value)||nodes.find(n=>n!==from)
        if(!from||!to){status.textContent='先に接続する部品を2つ追加してください。';return}
        part=connection(kind,candidate.fields.find(f=>f.name==='線の種類')?.value,from.id,to.id)
      }
    }
    insert(part)
  }
  function adjacent(row,delta){
    const next=rows.find(r=>delta>0?r.index===row.end+1:r.end===row.index-1)
    if(!next||next.locked||row.locked||next.indent!==row.indent)return
    if(row.node&&next.node||row.edge&&next.edge||row.title===next.title||row.series&&next.series)return next
  }
  function move(row,dest){
    if(!dest||row===dest)return
    const block=lines.splice(row.index,row.end-row.index+1)
    const index=dest.index>row.index?dest.end+1-block.length:dest.index
    lines.splice(index,0,...block)
    if(row.bits)repack()
    commit(index)
  }
  function reparent(row,parent){
    if(row.locked||!parent||parent.index>=row.index&&parent.index<=row.end)return
    const diff=parent.indent+2-row.indent
    const block=lines.splice(row.index,row.end-row.index+1).map(line=>' '.repeat(Math.max(0,line.search(/\S/)+diff))+line.trimStart())
    const index=parent.end+1-(parent.end>=row.index?block.length:0)
    lines.splice(index,0,...block);commit(index)
  }
  function repack(){
    let bit=0
    for(const r of readRows(lines,kind))if(r.bits){
      const size=rows.find(row=>row.index===r.index&&row.original===r.original)?.bits||r.bits
      lines[r.index]=lines[r.index].replace(/\d+-\d+/,bit+'-'+(bit+size-1))
      bit+=size
    }
  }
  function remove(row){
    const deleting=rows.filter(r=>!r.locked&&(row?r===row:chosen.has(r.index)))
    if(!deleting.length)return
    const drop=new Set()
    for(const r of deleting)for(let i=r.index;i<=r.end;i++)drop.add(i)
    const ids=new Set(rows.filter(r=>drop.has(r.index)&&r.node).map(r=>r.id))
    for(const r of rows){
      if((r.edge||r.note)&&r.fields.some(f=>['接続元','接続先'].includes(f.name)&&ids.has(f.value)))drop.add(r.index)
    }
    const keep=rows.filter(r=>!drop.has(r.index))
    if(!keep.length||pie&&!keep.some(r=>r.slice)||rows.some(r=>r.series)&&!keep.some(r=>r.series)){
      status.textContent='表示する項目を1つ以上残してください。';return
    }
    if(deleting.some(r=>r.task&&keep.some(n=>n.fields.some(f=>f.value==='after '+r.task)))){
      status.textContent='先行作業になっています。後続の作業を変更してから削除してください。';return
    }
    for(const i of [...drop].sort((a,b)=>b-a))lines.splice(i,1)
    if(kind==='packet-beta')repack()
    commit(null)
  }
  function resizeSeries(delta){
    const axis=rows.find(r=>r.title==='軸'||r.title==='横軸')
    if(!axis)return
    const radar=kind==='radar-beta',num=axis.fields.length+delta
    if(num<(radar?3:1)){status.textContent=radar?'軸は3つ以上必要です。':'項目は1つ以上必要です。';return}
    const codes=axis.fields.map((f,i)=>radar?axis.keys[i].slice(5)+'["'+f.value+'"]':serializeField(kind,f))
    if(delta>0){
      let id='axis'+num
      while(axis.keys.includes('axis:'+id))id+='a'
      codes.push(radar?id+'["項目'+num+'"]':'"項目'+num+'"')
    }else codes.pop()
    lines[axis.index]=radar?'  axis '+codes.join(', '):'  x-axis ['+codes.join(', ')+']'
    for(const row of rows.filter(r=>r.series)){
      const values=row.fields.filter(f=>f.type==='number').map(f=>f.value)
      if(delta>0)values.push('30')
      else values.pop()
      lines[row.index]=lines[row.index].replace(radar?/\{[^}]*\}/:/\[[^\]]*\]/,(radar?'{':'[')+values.join(', ')+(radar?'}':']'))
    }
    commit(axis.index);focusField(selectedRow(),num-1)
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
    const choices=f.options&&Object.hasOwn(f.options,f.value)?f.options:null
    const input=el(choices?'select':'input')
    if(choices){
      for(const [id,label] of Object.entries(choices)){
        const opt=el('option','',label);opt.value=id;input.append(opt)
      }
    }
    else input.type=f.type||'text'
    input.setAttribute('aria-label',f.name)
    input.value=f.value
    if(input.type==='number'){
      input.step='any'
      if(['列数','上限','流量'].includes(f.name))input.min='1'
      if(f.name==='日数'){input.min='0';input.step='1'}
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
      if(kind==='sankey-beta'&&input.type==='text'&&(!/^[ -~]+$/.test(input.value)||/[",]/.test(input.value))){
        input.setCustomValidity('サンキー図の名前には半角英数字を使用してください。')
        status.textContent=input.validationMessage
        return
      }
      input.setCustomValidity('')
      if(row.slice&&i===0)input.setCustomValidity(!input.value.trim()||input.value.includes('"')?'空欄と二重引用符は使用できません。':'')
      if(row.slice&&i===1)input.setCustomValidity(/^\d+(?:\.\d{1,2})?$/.test(input.value)?'':'正の数値を小数点以下2桁まで入力してください。')
      if(!input.checkValidity()||(input.type==='number'&&!input.value)){
        status.textContent='入力した値を確認してください。無効な値は図に反映されません。';return
      }
      if(row.rename&&f.name==='名前'){
        if(!/^[\w\u0080-\uffff]+$/.test(input.value)){input.value=f.value;status.textContent='名前には空白や記号を使用できません。';return}
        if(rows.some(r=>r!==row&&r.rename&&r.fields[0].value===input.value)){input.value=f.value;status.textContent='この名前はすでに使用されています。';return}
        const from=f.value
        for(const r of rows){
          if(r!==row&&!r.fields.some(cell=>['接続元','接続先','ブランチ'].includes(cell.name)))continue
          for(const cell of [...r.fields].reverse()){
            if(cell.value!==from||r!==row&&!['接続元','接続先','ブランチ'].includes(cell.name))continue
            lines[r.index]=lines[r.index].slice(0,cell.start)+serializeField(kind,{...cell,value:input.value})+lines[r.index].slice(cell.end)
          }
        }
        commit(row.index);return
      }
      // 入力中に隣のセルの位置がずれないよう、最初の行を末尾から置換する。
      let value=row.original
      for(let j=row.fields.length-1;j>=0;j--){
        const cell=row.fields[j]
        if(i===j)cell.value=input.value
        const replacement=serializeField(kind,cell)
        value=value.slice(0,cell.start)+replacement+value.slice(cell.end)
      }
      lines[row.index]=value;change(lines.join('\n'),first);first=false
      if(row.slice)updateShares()
      updateChoices(row)
      render(150)
    }
    if(row.rename&&f.name==='名前')input.onchange=update
    else input.oninput=update
    input.onblur=()=>{
      first=true
      if(!input.checkValidity()||input.type==='number'&&!input.value){input.setCustomValidity('');input.value=f.value}
    }
    return input
  }
  function updateChoices(row){
    if(!row.node)return
    for(const option of grid.querySelectorAll('select option')){
      if(option.value===row.id)option.textContent=rowName(row)
    }
  }
  function build(){
    rows=readRows(lines,kind)
    const tools=el('div','diagram-grid-tools')
    tools.append(el('strong','',pie?'グラフのデータ':'要素の編集'))
    if(pie){
      const show=el('input'),label=el('label')
      show.type='checkbox';show.checked=/^\s*pie\s+showData\b/.test(lines[0])
      show.onchange=()=>{lines[0]=lines[0].replace(/^(\s*pie)(?:\s+showData)?/,'$1'+(show.checked?' showData':''));commit(null)}
      label.append(show,'値を表示');tools.append(label)
    }
    const expand=make(grid.classList.contains('detail')?'一覧表示':'選択行のみ',()=>{
      grid.classList.toggle('detail')
      expand.textContent=grid.classList.contains('detail')?'一覧表示':'選択行のみ'
      if(!selectedRow()&&rows.length)select(rows[0].index)
      fit()
    })
    tools.append(expand)
    grid.replaceChildren(tools)
    for(const row of rows){
      row.element=el('div','diagram-statement');row.element.dataset.row=row.index
      row.inputs=[]
      row.element.append(make(row.title,()=>select(row.index)))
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
    const fresh=readRows(lines,kind)
    for(const row of fresh){
      for(const key of row.keys)byKey.set(key,row)
      for(const f of row.fields){
        if(!f.value||f.options||f.type==='number')continue
        if(!byText.has(f.value))byText.set(f.value,row)
      }
    }
    const messages=fresh.filter(r=>r.edge)
    const links=view.querySelectorAll('g.message')
    links.forEach((node,i)=>{if(messages[i])node.dataset.row=messages[i].index})
    for(const node of view.querySelectorAll('[data-ast],[data-id],text')){
      const key=node.dataset.ast||node.dataset.id
      const text=node.textContent.trim()
      const message=node.closest('g.message')
      const row=(message&&rowOf(message))||byKey.get(key)||byText.get(text)||byText.get(text.split(': ').at(-1))
      if(!row)continue
      node.dataset.row=row.index
      node.dataset.shapeName=row.title
      const i=row.fields.findIndex(f=>f.value===text&&!f.options)
      if(i>=0)node.dataset.field=i
    }
    for(const node of view.querySelectorAll('[data-row]')){
      const row=rowOf(node)
      if(!row)continue
      if(row.node)node.dataset.endpoint=row.id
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
  function inline(row,target){
    const original=row.inputs[row.primary]
    if(!original||original.type!=='text'){focusField(row);return}
    const field=el('input','diagram-data-inline')
    const rect=target.getBoundingClientRect(),bounds=cards.getBoundingClientRect()
    const width=Math.min(280,Math.max(160,rect.width+32))
    field.style.width=width+'px';field.style.left=Math.max(0,Math.min(bounds.width-width,rect.left-bounds.left+(rect.width-width)/2))+'px'
    field.style.top=Math.max(0,Math.min(bounds.height-35,rect.top-bounds.top+rect.height/2-17))+'px'
    field.value=original.value;field.setAttribute('aria-label','図上で編集')
    const before=original.value
    field.oninput=()=>{
      if(original.oninput){original.value=field.value;original.oninput()}
    }
    field.onblur=()=>{
      if(original.onchange&&field.value!==before){original.value=field.value;original.onchange()}
      original.onblur?.()
      field.remove()
    }
    field.onkeydown=event=>{
      if(event.isComposing||event.keyCode===229)return
      if(!['Escape','Enter'].includes(event.key))return
      event.preventDefault();event.stopPropagation()
      if(event.key==='Escape'){field.value=before;field.oninput()}
      view.focus({preventScroll:true})
    }
    cards.append(field);field.focus();field.select()
  }
  function pick(e,edit){
    if(dragged)return
    const target=e.target.closest('[data-row]'),row=rowOf(target)
    if(connecting){if(!edit)link(row);return}
    if(!row){select(null);return}
    if(e.ctrlKey||e.metaKey||e.shiftKey){
      if(chosen.has(row.index))chosen.delete(row.index)
      else chosen.add(row.index)
      selected=chosen.size===1?[...chosen][0]:null
      paintSelection()
    }else select(row.index)
    if(edit)inline(row,target)
    else view.focus({preventScroll:true})
  }
  function hover(event){
    const target=event.target.closest('[data-row]')
    if(!target||event.buttons||!target.dataset.shapeName){tooltip.hidden=true;return}
    const bounds=cards.getBoundingClientRect()
    tooltip.textContent=target.dataset.shapeName;tooltip.hidden=false
    tooltip.style.left=Math.max(0,Math.min(bounds.width-tooltip.offsetWidth,event.clientX-bounds.left+12))+'px'
    tooltip.style.top=Math.max(0,event.clientY-bounds.top-32)+'px'
  }
  function selectMany(ids){
    chosen.clear()
    for(const id of ids)chosen.add(id)
    selected=chosen.size===1?[...chosen][0]:null
    paintSelection()
  }
  function marquee(e){
    const box=el('div','diagram-data-marquee'),bounds=cards.getBoundingClientRect()
    const previous=e.ctrlKey||e.metaKey||e.shiftKey?[...chosen]:[]
    const objects=[...view.querySelectorAll('[data-row]')].map(node=>[Number(node.dataset.row),node.getBoundingClientRect()])
    const originX=e.clientX,originY=e.clientY
    view.setPointerCapture(e.pointerId)
    view.onpointermove=event=>{
      if(!dragged&&Math.hypot(event.clientX-originX,event.clientY-originY)<5)return
      dragged=true
      const left=Math.min(originX,event.clientX),top=Math.min(originY,event.clientY)
      const right=Math.max(originX,event.clientX),bottom=Math.max(originY,event.clientY)
      if(!box.isConnected)cards.append(box)
      Object.assign(box.style,{left:left-bounds.left+'px',top:top-bounds.top+'px',width:right-left+'px',height:bottom-top+'px'})
      chosen.clear()
      for(const id of previous)chosen.add(id)
      for(const [id,rect] of objects)if((rect.width||rect.height)&&rect.left>=left&&rect.top>=top&&rect.right<=right&&rect.bottom<=bottom)chosen.add(id)
      mark()
    }
    view.onpointerup=view.onpointercancel=event=>{
      view.onpointermove=view.onpointerup=view.onpointercancel=null
      box.remove()
      if(!dragged)return
      selectMany(event.type==='pointercancel'?previous:[...chosen])
      view.focus({preventScroll:true})
    }
  }
  view.onpointerdown=e=>{
    dragged=false;tooltip.hidden=true
    if(e.button!==0||connecting)return
    const target=e.target.closest('[data-row]'),row=rowOf(target)
    if(!row){marquee(e);return}
    if(row.locked)return
    const point=row.title==='座標'?e.target.closest('.data-point'):null
    const nest=['kanban','mindmap','treemap-beta'].includes(kind)
    if(!point&&!nest&&!adjacent(row,1)&&!adjacent(row,-1))return
    target.setPointerCapture(e.pointerId)
    const rects=point?[...view.querySelectorAll('.quadrant rect')].map(n=>n.getBoundingClientRect()):[]
    const left=Math.min(...rects.map(r=>r.left)),right=Math.max(...rects.map(r=>r.right))
    const top=Math.min(...rects.map(r=>r.top)),bottom=Math.max(...rects.map(r=>r.bottom))
    let dest=null,parent=null
    view.onpointermove=event=>{
      if(!dragged&&Math.hypot(event.clientX-e.clientX,event.clientY-e.clientY)<5)return
      dragged=true
      if(point&&rects.length){
        const root=point.ownerSVGElement,box=root.viewBox.baseVal,screen=root.getBoundingClientRect()
        const dx=(event.clientX-e.clientX)*box.width/screen.width,dy=(event.clientY-e.clientY)*box.height/screen.height
        point.style.transform='translate('+dx+'px,'+dy+'px)'
        return
      }
      const under=cards.ownerDocument.elementFromPoint(event.clientX,event.clientY)?.closest('.diagram-data-view [data-row]')
      dest=rowOf(under);parent=null
      if(dest&&dest!==row){
        if(nest&&dest.container==='indent'&&(dest.indent<row.indent||kind==='mindmap'&&event.shiftKey))parent=dest
        else{
          const direction=dest.index>row.index?1:-1
          for(let r=row;r!==dest;r=adjacent(r,direction)){
            if(!adjacent(r,direction)){dest=null;break}
          }
        }
      }
      chosen.clear();chosen.add(dest?.index??row.index);mark()
    }
    view.onpointerup=view.onpointercancel=event=>{
      view.onpointermove=view.onpointerup=view.onpointercancel=null
      if(point)point.style.transform=''
      if(!dragged||event.type==='pointercancel')return
      if(point&&rects.length){
        const coord=n=>Math.max(0,Math.min(1,n)).toFixed(2)
        const x=coord((event.clientX-left)/(right-left)),y=coord((bottom-event.clientY)/(bottom-top))
        lines[row.index]=lines[row.index].replace(/\[[\d.]+,\s*[\d.]+\]/,'['+x+', '+y+']')
        commit(row.index)
      }else if(parent)reparent(row,parent)
      else if(dest&&dest!==row)move(row,dest)
      else select(row.index)
    }
  }
  view.onclick=e=>pick(e,false)
  view.ondblclick=e=>pick(e,true)
  view.addEventListener('pointermove',hover)
  view.onpointerleave=()=>{tooltip.hidden=true}
  for(const name of toolsByKind[kind]||[]){
    const code=templates.get(name)||extraParts[name]
    if(code)bar.append(make(name+'を追加',()=>add(uniquePart(currentCode(),code,kind))))
  }
  if(['xychart-beta','radar-beta'].includes(kind)){
    bar.append(make('項目を追加',()=>resizeSeries(1)),make('末尾の項目を削除',()=>resizeSeries(-1)))
  }
  if(graph){
    for(const [type,name] of Object.entries(graph)){const opt=el('option','',name);opt.value=type;lineType.append(opt)}
    lineType.hidden=lineType.options.length===1
    bar.append(connect,lineType)
  }
  build();select(null);render()
  return {
    view,add,
    clearSelection(){
      if(!chosen.size&&!connecting)return false
      startConnection(false);return true
    },
    keydown(e){
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='a'){
        e.preventDefault();startConnection(false)
        selectMany([...view.querySelectorAll('[data-row]')].map(n=>Number(n.dataset.row)))
        return
      }
      if(!chosen.size)return
      if(['Backspace','Delete'].includes(e.key)){e.preventDefault();remove();return}
      const row=selectedRow()
      if(!row)return
      if(e.key==='F2'){e.preventDefault();focusField(row)}
      if(e.altKey&&['ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();move(row,adjacent(row,e.key==='ArrowUp'?-1:1))}
    },
    dispose(){ticket++;clearTimeout(timer)}
  }
}
