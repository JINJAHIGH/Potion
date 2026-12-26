import {diagramCatalog,diagramKind,partExample} from './diagram-catalog.js'
import {icon} from './icons.js'
import {shapes,parseDiagram,diagramCode,renderDiagram} from './diagrams.js'
import {editData,uniquePart} from './diagram-data.js'
import {diagramWindow,focusDiagram} from './diagram-window.js'
import {exportDiagram} from './diagram-export.js'

const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n}
const svg=(tag,attrs)=>{const n=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [key,value] of Object.entries(attrs||{}))n.setAttribute(key,value);return n}
let thumbnails
const partImages=new Map()
function partThumbnail(code){
  if(!partImages.has(code))partImages.set(code,renderDiagram(code).then(value=>'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(value)).catch(error=>{partImages.delete(code);throw error}))
  return partImages.get(code)
}

// 自動配置と編集用の図形には、プレビューと同じ描画結果を使う。
// 図全体の複製は避け、各ノードに必要な要素とスタイルだけを残す。
async function renderShapes(code){
  const host=el('div')
  host.style.cssText='position:fixed;left:-20000px;top:0;visibility:hidden;pointer-events:none;'
  host.innerHTML=await renderDiagram(code)
  document.body.append(host)
  try{
    const root=host.querySelector('svg'),inverse=root.getScreenCTM().inverse(),result=new Map()
    for(const part of root.querySelectorAll('g.node[data-id]')){
      const b=part.getBBox()
      if(!b.width||!b.height)continue
      const point=new DOMPoint(b.x,b.y).matrixTransform(part.getScreenCTM()).matrixTransform(inverse)
      const copy=root.cloneNode(false),group=part.parentElement.cloneNode(false),node=part.cloneNode(true)
      copy.removeAttribute('id')
      copy.setAttribute('aria-hidden','true')
      copy.setAttribute('viewBox',[b.x,b.y,b.width,b.height].join(' '))
      copy.setAttribute('width',b.width)
      copy.setAttribute('height',b.height)
      copy.style.maxWidth='none'
      copy.style.overflow='visible'
      group.removeAttribute('transform')
      node.removeAttribute('transform')
      group.append(node)
      copy.append(group)
      result.set(part.dataset.id,{x:point.x,y:point.y,width:b.width,height:b.height,svg:copy})
    }
    return result
  }finally{host.remove()}
}

function shapeThumbnails(){
  return thumbnails ||= (async()=>{
    const nodes=Object.keys(shapes).map((shape,i)=>({id:'Shape'+i,shape,label:shapes[shape][0]}))
    const parts=await renderShapes(diagramCode({flow:true,direction:'TD',nodes,edges:[],custom:''})),result={}
    for(const node of nodes){
      const copy=parts.get(node.id)?.svg
      if(!copy)continue
      const b=copy.viewBox.baseVal
      copy.setAttribute('viewBox',[b.x-6,b.y-6,b.width+12,b.height+12].join(' '))
      copy.setAttribute('width','140')
      copy.setAttribute('height','64')
      result[node.shape]='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(copy))
    }
    return result
  })().catch(error=>{thumbnails=null;throw error})
}

export function editDiagram(source,commit,owner){
  if(focusDiagram())return
  let model=parseDiagram(source),selected=null,connectFrom=null,connecting=false,dirty=false,busy=false,zoom=1,history=[],future=[]
  let clipboard=null,pasteAt=null,previewMode=false,previewTicket=0,layoutTicket=0,shapeTimer,dataEditor
  const pictures=new Map()
  const dialog=el('dialog','settings-dialog diagram-dialog');dialog.setAttribute('aria-label','Mermaidのビジュアル編集')
  const header=el('div','diagram-header'),heading=el('h2','','Mermaidのビジュアル編集'),actions=el('div','diagram-actions')
  const status=el('p','diagram-status');status.setAttribute('role','status')
  const body=el('div','diagram-body'),palette=el('aside','diagram-palette'),center=el('div','diagram-center'),inspector=el('aside','diagram-inspector')
  const viewport=el('div','diagram-viewport'),stage=el('div','diagram-stage'),canvas=el('div','diagram-canvas'),wires=svg('svg',{class:'diagram-wires'})
  canvas.tabIndex=-1
  const preview=el('div','diagram-layout-preview');preview.hidden=true
  const codePanel=el('details','diagram-code-panel'),summary=el('summary','','コードとカスタムコード'),full=el('textarea'),custom=el('textarea')
  full.setAttribute('aria-label','Mermaidコード');custom.setAttribute('aria-label','カスタムコード');full.spellcheck=custom.spellcheck=false
  const make=(label,run,glyph)=>{const b=el('button','',label);b.type='button';b.onclick=run;if(glyph){b.replaceChildren(icon(glyph));b.setAttribute('aria-label',label);b.title=label}return b}
  const snapshot=()=>JSON.stringify(model)
  function checkpoint(){history.push(snapshot());if(history.length>80)history.shift();future=[];dirty=true;dialog.dataset.dirty='true'}
  async function closeEditor(){
    if(busy||dialog.dataset.exporting==='true')return
    if(dirty){
      body.inert=actions.inert=true
      try{await commit(diagramCode(model));dirty=false;dialog.dataset.dirty='false'}
      catch(error){status.textContent='ページに反映できません。'+error.message;discard.hidden=false;return}
      finally{body.inert=actions.inert=false}
    }
    dialog.close()
  }
  function restore(stack,other){
    if(!stack.length)return
    other.push(snapshot())
    dirty=true;dialog.dataset.dirty='true'
    changeModel(JSON.parse(stack.pop()),false)
  }
  const close=make('閉じる',closeEditor);close.className='settings-primary'
  const discard=make('変更を破棄',()=>{
    if(dialog.ownerDocument.defaultView.confirm('編集中の図の変更を反映せずに閉じますか？'))dialog.close()
  });discard.hidden=true
  const detach=make('別ウィンドウで開く');detach.className='diagram-detach'
  const write=make('書き出す',async()=>{
    dialog.dataset.exporting='true'
    body.inert=actions.inert=true
    status.textContent='保存先とファイルの種類を選択してください。'
    try{
      const result=await exportDiagram(dirty?diagramCode(model):source,window.Note.diagramApi)
      status.textContent=result.cancelled?'書き出しをキャンセルしました。':'書き出しました。'+result.path
    }catch(error){status.textContent='書き出せませんでした。'+error.message}
    finally{dialog.dataset.exporting='false';body.inert=actions.inert=false;write.focus()}
  })
  write.prepend(icon('export'))
  const update=make('自動配置',()=>layout())
  const undo=make('元に戻す',()=>restore(history,future),'back')
  const redo=make('やり直す',()=>restore(future,history),'next')
  actions.append(detach,undo,redo,write,update,discard,close);header.append(heading,actions)
  const direction=el('select');direction.setAttribute('aria-label','図の方向')
  for(const [value,label] of [['TD','上から下'],['LR','左から右'],['BT','下から上'],['RL','右から左']]){const opt=el('option','',label);opt.value=value;direction.append(opt)}
  direction.onchange=()=>{checkpoint();model.direction=direction.value;layout(true)}
  const kindSelect=el('select');kindSelect.setAttribute('aria-label','図の種類')
  for(const [id,label] of diagramCatalog){const option=el('option','',label);option.value=id;kindSelect.append(option)}
  kindSelect.onchange=()=>{
    if(diagramCode(model).trim()&&!dialog.ownerDocument.defaultView.confirm('図の種類を変更し、見本から作り直しますか？現在の図は「元に戻す」で戻せます。')){kindSelect.value=diagramKind(diagramCode(model))?.[0]||'flowchart';return}
    checkpoint();zoom=1;previewMode=false
    changeModel(parseDiagram(diagramCatalog.find(item=>item[0]===kindSelect.value)[2]))
  }
  const search=el('input');search.type='search';search.placeholder='部品を検索';search.setAttribute('aria-label','部品を検索')
  function section(title,...controls){
    const group=el('details','diagram-group'),heading=el('summary','',title),content=el('div','diagram-group-items')
    heading.prepend(icon('right'));group.open=true
    content.append(...controls);group.append(heading,content)
    return group
  }
  search.oninput=()=>{for(const button of palette.querySelectorAll('.diagram-shape-button,.diagram-part'))button.hidden=!button.textContent.toLowerCase().includes(search.value.toLowerCase())}

  const shapeGrid=el('div','diagram-shape-grid')
  for(const [kind,[label]] of Object.entries(shapes)){
    const button=make(label,()=>addNode(kind,nextPosition()))
    button.draggable=true;button.dataset.shape=kind;button.title=label
    button.ondragstart=e=>{setConnecting(false);e.dataTransfer.setData('application/x-potion-shape',kind)}
    button.className='diagram-shape-button'
    const sample=el('img','diagram-shape-preview');sample.alt='';sample.draggable=false
    button.replaceChildren(sample,el('small','',label));shapeGrid.append(button)
  }
  shapeThumbnails().then(images=>{if(!dialog.isConnected)return;for(const button of shapeGrid.children){const source=images[button.dataset.shape];if(source)button.querySelector('img').src=source}}).catch(()=>{for(const image of shapeGrid.querySelectorAll('img'))image.hidden=true})
  function setConnecting(value){
    connecting=value;connectFrom=null
    connect.setAttribute('aria-pressed',String(value))
    status.textContent=value?'接続元、接続先の順に図形を押してください。':''
  }
  const connect=make('線でつなぐ',()=>{selected=null;setConnecting(!connecting);inspect()})
  const edgeKinds=[['-->','矢印'],['---','線'],['-.->','点線矢印'],['==>','太い矢印'],['<-->','双方向']]
  const edgeKind=el('select');edgeKind.setAttribute('aria-label','線の種類')
  for(const [value,label] of edgeKinds){const option=el('option','',label);option.value=value;edgeKind.append(option)}
  const edgeHeader=section('接続',connect,edgeKind)
  const parts=el('div','diagram-parts')
  palette.append(section('図の種類',kindSelect,direction),edgeHeader,section('部品',search,shapeGrid,parts))
  const tools=el('div','diagram-canvas-tools'),scale=el('span','','100%')
  function bounds(){
    let width=0,height=0
    for(const node of model.nodes){
      const size=measure(node)
      width=Math.max(width,node.x+size.width+36)
      height=Math.max(height,node.y+size.height+36)
    }
    return {width,height}
  }
  function resize(delta=0){
    if(delta)zoom=Math.max(.001,Math.min(4,zoom<.12?zoom*(delta>0?1.5:2/3):zoom+delta))
    canvas.style.transform='scale('+zoom+')'
    stage.style.width=parseFloat(canvas.style.width)*zoom+'px'
    stage.style.height=parseFloat(canvas.style.height)*zoom+'px'
    const root=previewMode?preview.querySelector('svg'):dataEditor?.view.querySelector('svg')
    if(root){
      const box=root.viewBox.baseVal
      root.style.maxWidth='none'
      root.style.width=box.width*zoom+'px'
      root.style.height=box.height*zoom+'px'
    }
    scale.textContent=Number((zoom*100).toFixed(zoom<.1?2:0))+'%'
  }
  function fit(){
    const area=previewMode?preview:model.flow?viewport:dataEditor?.view
    if(!area)return
    const box=area===viewport?bounds():area.querySelector('svg')?.viewBox.baseVal
    if(!box?.width||!box?.height)return
    // 大図では10%未満も許可する。余白とスクロールバーを含めて収める。
    const pad=area===viewport?8:44
    zoom=Math.min(2,Math.max(1,area.clientWidth-pad)/box.width,Math.max(1,area.clientHeight-pad)/box.height)
    resize();area.scrollTo(0,0)
  }
  tools.append(make('縮小',()=>resize(-.1),'minus'),scale,make('拡大',()=>resize(.1),'plus'),make('全体を表示',fit))
  const toggle=el('div','diagram-toggle');toggle.setAttribute('role','tablist');toggle.setAttribute('aria-label','図の表示')
  const editMode=make('編集',()=>setMode(false)),previewModeButton=make('プレビュー',()=>setMode(true))
  for(const b of [editMode,previewModeButton])b.setAttribute('role','tab')
  toggle.append(editMode,previewModeButton);tools.append(toggle)
  function setMode(value){
    previewMode=value;sync();resize()
    if(value)renderPreview()
  }

  canvas.append(wires);stage.append(canvas);viewport.append(stage);center.append(tools,viewport,preview)
  const customLabel=el('label','','カスタムコード（既存の複雑な構文も保持します）')
  codePanel.append(summary,el('label','','全体コード（「コードを反映」で部品へ読込み）'),full,make('コードを反映',()=>{checkpoint();changeModel(parseDiagram(full.value))}),customLabel,custom)
  custom.oninput=()=>{checkpoint();model.custom=custom.value;sync()}
  custom.onchange=()=>{if(previewMode)renderPreview();else scheduleShapes()}
  const cards=el('div','diagram-statement-list');center.insertBefore(cards,preview)
  const partObserver=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries)if(isIntersecting){
      partObserver.unobserve(target)
      partThumbnail(target.dataset.example).then(src=>{if(target.isConnected)target.src=src}).catch(()=>{target.hidden=true})
    }
  },{root:palette})
  function renderCards(){
    dataEditor?.dispose();dataEditor=null
    cards.replaceChildren();partObserver.disconnect();parts.replaceChildren()
    const kind=diagramKind(diagramCode(model));kindSelect.value=kind?.[0]||'flowchart'
    for(const [label,code] of kind?.[3]||[]){
      const b=make(label,()=>{
        setConnecting(false);selected=null;previewMode=false
        const part=uniquePart(diagramCode(model),code,kind[0])
        if(!model.flow){sync();dataEditor.add(part);return}
        checkpoint();model.custom+=(model.custom?'\n':'')+part;draw()
      })
      b.className='diagram-part'
      const sample=el('img','diagram-part-preview');sample.alt='';sample.draggable=false;sample.dataset.example=partExample(kind,code)
      b.replaceChildren(sample,el('small','',label));b.title=label+'を追加した描画例';parts.append(b);partObserver.observe(sample)
    }
    if(!model.flow){
      dataEditor=editData({
        cards,inspector,make,el,status,source:model.custom,kind:kind?.[0],resize,fit,
        change(code,start){if(start)checkpoint();model.custom=code;sync()}
      })
    }
    search.oninput()
  }
  function changeModel(next,arrange=true){
    layoutTicket++;clearTimeout(shapeTimer)
    model=next;selected=null;pasteAt=null
    setConnecting(false);pictures.clear()
    draw(false);renderCards()
    if(previewMode)renderPreview()
    if(model.flow&&model.nodes.length){
      if(arrange&&dialog.ownerDocument.activeElement!==full)layout(true)
      else scheduleShapes(arrange)
    }
  }
  full.oninput=()=>{checkpoint();changeModel(parseDiagram(full.value))}
  const properties=section('プロパティ',inspector);properties.classList.add('diagram-properties')
  center.append(codePanel);body.append(palette,center,properties);dialog.append(header,body,status);document.body.append(dialog)
  function setBusy(value){
    busy=value
    for(const control of dialog.querySelectorAll('button,input,textarea,select'))control.disabled=value
    if(!value)sync()
  }
  function sync(){
    if(dialog.ownerDocument.activeElement!==full)full.value=diagramCode(model)
    if(dialog.ownerDocument.activeElement!==custom)custom.value=model.custom
    direction.value=model.direction;undo.disabled=!history.length;redo.disabled=!future.length
    direction.hidden=shapeGrid.hidden=edgeHeader.hidden=connect.hidden=edgeKind.hidden=customLabel.hidden=custom.hidden=!model.flow
    viewport.hidden=previewMode||!model.flow;cards.hidden=previewMode||model.flow;preview.hidden=!previewMode
    editMode.setAttribute('aria-selected',String(!previewMode));previewModeButton.setAttribute('aria-selected',String(previewMode));toggle.dataset.mode=previewMode?'preview':'edit'
    update.hidden=!model.flow
    summary.textContent=model.flow?'コードとカスタムコード':'コード'
  }

  function measure(node){
    const pic=pictures.get(node.id)
    return pic?.shape===node.shape?pic:{width:152,height:48}
  }
  function nextPosition(){
    const x=(viewport.scrollLeft+38)/zoom,y=(viewport.scrollTop+38)/zoom
    const pos={x,y}
    for(const node of model.nodes){
      const size=measure(node)
      if(Math.abs(node.y-y)<size.height+40)pos.x=Math.max(pos.x,node.x+size.width+40)
    }
    if(pos.x+170>x+viewport.clientWidth/zoom){
      pos.x=x
      for(const node of model.nodes)if(Math.abs(node.x-x)<measure(node).width+50)pos.y=Math.max(pos.y,node.y+measure(node).height+45)
    }
    return pos
  }
  const additive=e=>e.shiftKey||e.ctrlKey||e.metaKey
  function selectNodes(ids){
    selected=ids.size?{type:'node',ids}:null
    pasteAt=null
  }
  function selectNode(id,toggle=false){
    const ids=new Set(toggle?selected?.ids:[])
    if(ids.has(id))ids.delete(id)
    else ids.add(id)
    selectNodes(ids);inspect()
  }
  function selectedGroup(){
    const {ids}=selected
    const nodes=model.nodes.filter(node=>ids.has(node.id))
    const edges=model.edges.filter(edge=>ids.has(edge.from)&&ids.has(edge.to))
    const left=Math.min(...nodes.map(n=>n.x)),top=Math.min(...nodes.map(n=>n.y))
    const right=Math.max(...nodes.map(n=>n.x+measure(n).width))
    // 元の図を後から移動・編集してもコピー内容や相対位置は変えない。
    return {
      nodes:nodes.map(node=>({...node,x:node.x-left,y:node.y-top})),
      edges:edges.map(edge=>({...edge})),
      next:{x:right+28,y:top},
    }
  }
  function insertGroup(group,position){
    if(!model.flow||busy)return
    checkpoint();setConnecting(false);previewMode=false
    const {x,y}=position||group.next
    const used=new Set([...model.nodes.map(n=>n.id),...(model.custom.match(/\bP\d+\b/g)||[])])
    const ids=new Map()
    let n=1
    for(const source of group.nodes){
      while(used.has('P'+n))n++
      const id='P'+n++
      ids.set(source.id,id)
      model.nodes.push({...source,id,x:Math.max(6,x)+source.x,y:Math.max(6,y)+source.y})
    }
    for(const edge of group.edges){
      model.edges.push({...edge,id:crypto.randomUUID(),from:ids.get(edge.from),to:ids.get(edge.to)})
    }
    selectNodes(new Set(ids.values()));draw()
    const item=canvas.querySelector('.diagram-node.selected')
    item.focus({preventScroll:true});item.scrollIntoView({block:'nearest',inline:'nearest'})
  }
  function addNode(shape,position){
    insertGroup({nodes:[{shape,label:shapes[shape][0],x:0,y:0}],edges:[]},position)
  }
  function removeSelection(){
    if(!selected)return
    checkpoint()
    if(selected.type==='node'){
      model.nodes=model.nodes.filter(n=>!selected.ids.has(n.id))
      model.edges=model.edges.filter(e=>!selected.ids.has(e.from)&&!selected.ids.has(e.to))
      for(const id of selected.ids)pictures.delete(id)
    }else model.edges=model.edges.filter(e=>e.id!==selected.id)
    selected=null;setConnecting(false);draw();canvas.focus({preventScroll:true})
  }
  function canvasPoint(event){
    const r=canvas.getBoundingClientRect()
    return {x:(event.clientX-r.left)/zoom,y:(event.clientY-r.top)/zoom}
  }
  viewport.ondragover=e=>{if(e.dataTransfer.types.includes('application/x-potion-shape'))e.preventDefault()}
  viewport.ondrop=e=>{
    const shape=e.dataTransfer.getData('application/x-potion-shape')
    if(!Object.hasOwn(shapes,shape))return
    e.preventDefault();e.stopPropagation();addNode(shape,canvasPoint(e))
  }
  let cancelMarquee
  viewport.onpointerdown=e=>{
    if(busy||!e.isPrimary||e.button!==0||![viewport,stage,canvas,wires].includes(e.target))return
    if(e.target===viewport&&(e.offsetX>=viewport.clientWidth||e.offsetY>=viewport.clientHeight))return
    e.preventDefault()
    canvas.focus({preventScroll:true});setConnecting(false)
    const start=canvasPoint(e),existing=additive(e)?selected?.ids:null
    const marquee=el('div','diagram-marquee')
    selectNodes(new Set(existing));pasteAt=start;inspect()
    viewport.setPointerCapture(e.pointerId)
    viewport.onpointermove=event=>{
      if(event.pointerId!==e.pointerId)return
      if(!marquee.isConnected){
        if(Math.hypot(event.clientX-e.clientX,event.clientY-e.clientY)<3)return
        viewport.append(marquee)
      }
      const point=canvasPoint(event)
      const left=Math.min(start.x,point.x),right=Math.max(start.x,point.x)
      const top=Math.min(start.y,point.y),bottom=Math.max(start.y,point.y)
      marquee.style.left=left*zoom+'px';marquee.style.top=top*zoom+'px'
      marquee.style.width=(right-left)*zoom+'px';marquee.style.height=(bottom-top)*zoom+'px'
      const ids=new Set(existing)
      for(const node of model.nodes){
        const size=measure(node)
        if(node.x>=left&&node.y>=top&&node.x+size.width<=right&&node.y+size.height<=bottom)ids.add(node.id)
      }
      selectNodes(ids);paintSelection()
    }
    const finish=event=>{
      if(event&&event.pointerId!==e.pointerId)return
      viewport.onpointermove=viewport.onpointerup=viewport.onpointercancel=viewport.onlostpointercapture=null
      if(viewport.hasPointerCapture(e.pointerId))viewport.releasePointerCapture(e.pointerId)
      cancelMarquee=null;marquee.remove();inspect()
    }
    cancelMarquee=viewport.onpointerup=viewport.onpointercancel=viewport.onlostpointercapture=finish
  }
  function connectNode(id){
    if(!connectFrom){connectFrom=id;status.textContent='接続先を選んでください。';inspect();return}
    checkpoint()
    model.edges.push({id:crypto.randomUUID(),from:connectFrom,to:id,kind:edgeKind.value,label:''})
    setConnecting(false);status.textContent='接続しました。';draw()
  }
  function drawWires(){
    wires.replaceChildren()
    const defs=svg('defs'),marker=svg('marker',{id:'diagram-arrow',viewBox:'0 0 10 10',refX:9,refY:5,markerWidth:7,markerHeight:7,orient:'auto-start-reverse'})
    marker.append(svg('path',{d:'M 0 0 L 10 5 L 0 10 z',fill:'currentColor'}));defs.append(marker);wires.append(defs)
    const nodes=new Map(model.nodes.map(n=>[n.id,n]))
    for(const edge of model.edges){
      const from=nodes.get(edge.from),to=nodes.get(edge.to)
      if(!from||!to)continue
      const a=measure(from),b=measure(to)
      const x1=from.x+a.width/2,y1=from.y+a.height/2,x2=to.x+b.width/2,y2=to.y+b.height/2,dx=x2-x1,dy=y2-y1
      function endPoint(size,shape,margin){
        const w=Math.abs(dx)/(size.width/2+margin),h=Math.abs(dy)/(size.height/2+margin)
        const distance=shape==='diamond'?w+h:['circle','double','dbl-circ'].includes(shape)?Math.hypot(w,h):Math.max(w,h)
        return Math.min(.95,1/distance)
      }
      const start=endPoint(a,from.shape,3),end=endPoint(b,to.shape,4)
      const attrs={x1:x1+dx*start,y1:y1+dy*start,x2:x2-dx*end,y2:y2-dy*end,stroke:'currentColor','stroke-width':edge.kind==='==>'?4:2}
      if(edge.kind!=='---')attrs['marker-end']='url(#diagram-arrow)'
      if(edge.kind==='<-->')attrs['marker-start']='url(#diagram-arrow)'
      if(edge.kind==='-.->')attrs['stroke-dasharray']='6 5'
      const line=from.id===to.id?svg('path',{...attrs,d:'M '+(x1+a.width/2)+' '+y1+' c 58 -50 58 50 0 12',fill:'none'}):svg('line',attrs)
      line.dataset.id=edge.id;line.dataset.from=edge.from;line.dataset.to=edge.to
      line.style.pointerEvents='stroke';line.style.cursor='pointer'
      line.onclick=()=>{setConnecting(false);selected={type:'edge',id:edge.id};pasteAt=null;canvas.focus({preventScroll:true});inspect()}
      paintWire(line)
      wires.append(line)
      if(edge.label){
        const text=svg('text',{x:(attrs.x1+attrs.x2)/2,y:(attrs.y1+attrs.y2)/2-6,'text-anchor':'middle',fill:'currentColor','font-size':13})
        text.textContent=edge.label;text.style.pointerEvents='all';text.onclick=line.onclick;wires.append(text)
      }
    }
  }
  function resizeCanvas(){
    const box=bounds(),width=Math.max(1800,box.width),height=Math.max(1200,box.height)
    canvas.style.width=width+'px';canvas.style.height=height+'px'
    wires.setAttribute('width',width);wires.setAttribute('height',height)
    resize()
  }
  function paintNode(item,node){
    item.style.left=node.x+'px';item.style.top=node.y+'px'
    item.dataset.shapeName=shapes[node.shape]?.[0]||node.shape
    item.title=item.dataset.shapeName+' · '+node.id+' · '+node.label
    item.setAttribute('aria-label',node.label||node.id)
    const size=measure(node)
    item.style.width=size.width+'px';item.style.height=size.height+'px'
    if(size.svg&&size.label===node.label)item.replaceChildren(size.svg)
    else item.textContent=node.label
  }
  function inlineLabel(item,node){
    if(busy||connecting||canvas.querySelector('.diagram-inline'))return
    const field=el('input','diagram-inline')
    field.setAttribute('aria-label','図形のラベルを編集')
    field.value=node.label
    const size=measure(node),width=Math.max(140,size.width)
    field.style.width=width+'px'
    field.style.left=Math.max(0,node.x+(size.width-width)/2)+'px'
    field.style.top=Math.max(0,node.y+size.height/2-17)+'px'
    field.oninput=()=>{dialog.dataset.dirty=String(dirty||node.label!==field.value)}
    field.onblur=()=>{
      field.remove()
      dialog.dataset.dirty=String(dirty)
      if(node.label===field.value)return
      checkpoint();node.label=field.value;paintNode(item,node);inspect();sync();scheduleShapes()
    }
    field.onkeydown=e=>{
      if(e.isComposing||e.keyCode===229)return
      if(e.key==='Escape'||e.key==='Enter'){
        e.preventDefault();e.stopPropagation()
        if(e.key==='Escape')field.value=node.label
        item.focus({preventScroll:true})
      }
    }
    canvas.append(field);field.focus();field.select()
  }
  function startMove(){
    const buttons=new Map([...canvas.querySelectorAll('.diagram-node.selected')].map(button=>[button.dataset.id,button]))
    const group=model.nodes.filter(node=>buttons.has(node.id)).map(node=>({node,button:buttons.get(node.id),x:node.x,y:node.y}))
    const left=Math.min(...group.map(n=>n.x)),top=Math.min(...group.map(n=>n.y))
    return (dx,dy)=>{
      // 境界で移動量をまとめて制限し、左端・上端でも図形同士の距離を保つ。
      dx=Math.max(6-left,dx);dy=Math.max(6-top,dy)
      for(const {node,button,x,y} of group){
        node.x=x+dx;node.y=y+dy
        button.style.left=node.x+'px';button.style.top=node.y+'px'
      }
      drawWires()
    }
  }
  function draw(refresh=true){
    resizeCanvas()
    for(const item of canvas.querySelectorAll('.diagram-node,.diagram-inline'))item.remove()
    for(const node of model.nodes){
      const item=make(node.label,e=>{
        if(connecting)connectNode(node.id)
        else if(!e.detail)selectNode(node.id,additive(e)) // キーボードでの選択
      })
      item.className='diagram-node';item.dataset.id=node.id;item.dataset.shape=node.shape
      paintNode(item,node)
      item.ondblclick=()=>inlineLabel(item,node)
      item.onpointerdown=e=>{
        if(connecting||busy||!e.isPrimary||e.button!==0)return
        e.preventDefault();item.focus({preventScroll:true})
        const groupClick=!additive(e)&&selected?.ids?.has(node.id)&&selected.ids.size>1
        if(!groupClick)selectNode(node.id,additive(e))
        if(!selected?.ids?.has(node.id))return
        let move
        item.setPointerCapture(e.pointerId)
        item.onpointermove=event=>{
          const dx=event.clientX-e.clientX,dy=event.clientY-e.clientY
          if(!move&&Math.hypot(dx,dy)>3){checkpoint();move=startMove()}
          if(move)move(dx/zoom,dy/zoom)
        }
        const done=event=>{
          item.onpointermove=item.onpointerup=item.onpointercancel=item.onlostpointercapture=null
          if(move){resizeCanvas();sync()}
          else if(groupClick&&event.type==='pointerup')selectNode(node.id)
        }
        item.onpointerup=item.onpointercancel=item.onlostpointercapture=done
      }
      item.onkeydown=e=>{
        if(e.key==='F2'&&!connecting){e.preventDefault();selectNode(node.id);inlineLabel(item,node)}
      }
      canvas.append(item)
    }
    drawWires();inspect();sync()
    if(refresh&&model.flow&&model.nodes.some(n=>measure(n).label!==n.label))scheduleShapes()
  }
  function paintWire(line){
    const {id,from,to}=line.dataset
    const active=selected?.type==='edge'?selected.id===id:selected?.ids.has(from)&&selected.ids.has(to)
    line.classList.toggle('selected',!!active)
  }
  function paintSelection(){
    for(const button of canvas.querySelectorAll('.diagram-node')){
      const active=button.dataset.id===connectFrom||!!selected?.ids?.has(button.dataset.id)
      button.classList.toggle('selected',active);button.setAttribute('aria-pressed',String(active))
    }
    for(const line of wires.querySelectorAll('[data-id]'))paintWire(line)
  }
  function inspect(){
    inspector.replaceChildren(el('strong','','選択した部品'))
    paintSelection()
    const duplicate=()=>insertGroup(selectedGroup())
    if(selected?.ids?.size>1){
      inspector.append(el('strong','diagram-selection-count',selected.ids.size+' 個の図形'),
        el('p','','ドラッグまたは矢印キーでまとめて移動できます。'),
        el('p','','Shift＋クリックで選択を追加・解除できます。'),
        make('まとめて複製',duplicate),make('まとめて削除',removeSelection))
      return
    }
    const item=selected?.type==='edge'?model.edges.find(e=>e.id===selected.id):model.nodes.find(n=>selected?.ids.has(n.id))
    if(!item){
      inspector.append(el('p','','図形をダブルクリックするとラベルを編集できます。'),
        el('p','','余白からドラッグして図形を囲むか、Shift＋クリックで複数選択。Ctrl+A で全選択、Esc で解除できます。'),
        el('p','','Ctrl+C でコピーし、貼り付け先をクリックして Ctrl+V。Ctrl+D で隣に複製できます。'))
      return
    }
    const label=el('input');label.value=item.label;label.setAttribute('aria-label','ラベル')
    label.oninput=()=>{
      checkpoint();item.label=label.value
      if(selected.type==='node'){
        paintNode(canvas.querySelector('.diagram-node.selected'),item)
        scheduleShapes()
      }
      drawWires();sync()
    }
    inspector.append(el('label','','ラベル'),label)
    function selectField(title,key,choices){
      const input=el('select');input.setAttribute('aria-label',title)
      for(const [value,text] of choices){const option=el('option','',text);option.value=value;input.append(option)}
      input.value=item[key];input.onchange=()=>{checkpoint();item[key]=input.value;draw()}
      inspector.append(el('label','',title),input)
    }
    if(selected.type==='node'){
      inspector.append(el('p','',item.id));selectField('形','shape',Object.entries(shapes).map(([key,[label]])=>[key,label]))
      inspector.append(make('部品を複製',duplicate))
    }else{
      selectField('接続元','from',model.nodes.map(n=>[n.id,n.label]))
      selectField('接続先','to',model.nodes.map(n=>[n.id,n.label]))
      selectField('線の種類','kind',edgeKinds)
    }
    inspector.append(make('削除',removeSelection,'trash'))
  }
  async function renderPreview(){
    const ticket=++previewTicket
    try{
      const html=await renderDiagram(diagramCode(model))
      if(ticket!==previewTicket||!previewMode)return
      preview.innerHTML=html;resize();status.textContent='描画しました。'
    }catch(error){if(ticket===previewTicket){preview.textContent=error.message;status.textContent='コードを確認してください。'}}
  }
  function scheduleShapes(arrange=false){
    clearTimeout(shapeTimer);layoutTicket++
    shapeTimer=setTimeout(()=>layout(true,arrange,false),160)
  }
  async function layout(initial=false,arrange=true,block=true){
    if(busy||!model.flow)return
    clearTimeout(shapeTimer)
    const ticket=++layoutTicket
    if(block){setBusy(true);status.textContent='配置を更新しています…'}
    try{
      const code=diagramCode(model),result=await renderShapes(code)
      if(ticket!==layoutTicket||!dialog.isConnected||code!==diagramCode(model))return
      if(!initial)checkpoint()
      const buttons=new Map([...canvas.querySelectorAll('.diagram-node')].map(button=>[button.dataset.id,button]))
      for(const node of model.nodes){
        const pic=result.get(node.id)
        if(!pic)continue
        pictures.set(node.id,{...pic,shape:node.shape,label:node.label})
        if(arrange){
          node.x=Math.max(6,pic.x+20)
          node.y=Math.max(6,pic.y+20)
        }
        paintNode(buttons.get(node.id),node)
      }
      resizeCanvas();drawWires();sync()
      if(arrange)viewport.scrollTo(0,0)
      if(block)status.textContent=initial?'':'Mermaidの描画位置に再配置しました。'
    }catch(error){if(ticket===layoutTicket)status.textContent='図形を更新できません: '+error.message}
    finally{if(block)setBusy(false)}
  }
  dialog.onkeydown=e=>{
    e.stopPropagation()
    if(e.isComposing||e.keyCode===229||busy)return
    const ctrl=e.ctrlKey||e.metaKey,key=e.key.toLowerCase()
    if(ctrl&&key==='enter'){e.preventDefault();dialog.ownerDocument.activeElement?.blur();close.click();return}
    if(e.key==='Escape'&&(selected||connecting||cancelMarquee||dataEditor?.clearSelection())){
      e.preventDefault();cancelMarquee?.();selected=null;pasteAt=null;setConnecting(false);if(model.flow)inspect();return
    }
    if(e.target.matches('input,textarea,select')||e.target.isContentEditable)return
    if(ctrl&&key==='z'){e.preventDefault();(e.shiftKey?redo:undo).click();return}
    if(previewMode)return
    if(!model.flow){dataEditor?.keydown(e);return}
    if(cancelMarquee)return
    if(ctrl&&key==='a'){
      e.preventDefault();setConnecting(false);selectNodes(new Set(model.nodes.map(n=>n.id)))
      canvas.focus({preventScroll:true});inspect();return
    }
    if(selected&&['Delete','Backspace'].includes(e.key)){e.preventDefault();removeSelection();return}
    if(ctrl&&key==='v'&&clipboard){
      e.preventDefault()
      const position=pasteAt||clipboard.next
      insertGroup(clipboard,position)
      pasteAt={x:position.x+24,y:position.y+24}
      return
    }
    if(selected?.type!=='node')return
    if(ctrl&&key==='c'){
      e.preventDefault();clipboard=selectedGroup();pasteAt=null
      status.textContent='図形をコピーしました。貼り付ける位置をクリックして Ctrl+V。'
    }
    if(ctrl&&key==='d'){e.preventDefault();insertGroup(selectedGroup())}
    if(canvas.contains(e.target)&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){
      e.preventDefault();checkpoint()
      const move=startMove()
      move(e.key==='ArrowRight'?10:e.key==='ArrowLeft'?-10:0,e.key==='ArrowDown'?10:e.key==='ArrowUp'?-10:0)
      resizeCanvas();sync()
    }
  }
  dialog.oncancel=e=>{e.preventDefault();closeEditor()}
  const releaseWindow=diagramWindow(dialog,owner,detach,status,()=>{
    partObserver.disconnect()
    for(const image of parts.querySelectorAll('img:not([src])'))partObserver.observe(image)
    resize()
  })
  dialog.onclose=()=>{clearTimeout(shapeTimer);partObserver.disconnect();dataEditor?.dispose();dialog.remove();releaseWindow()}
  dialog.showModal();changeModel(model)
}
