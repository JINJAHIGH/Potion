import {diagramCatalog,diagramKind} from './diagram-catalog.js'
import {icon} from './icons.js'
import {shapes,parseDiagram,diagramCode,renderDiagram} from './diagrams.js'

const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n}
const svg=(tag,attrs)=>{const n=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [key,value] of Object.entries(attrs||{}))n.setAttribute(key,value);return n}
export function editDiagram(source,commit){
  if(document.querySelector('.diagram-dialog'))return
  let model=parseDiagram(source),selected=null,connectFrom=null,connecting=false,dirty=false,busy=false,zoom=1,history=[],future=[]
  const dialog=el('dialog','settings-dialog diagram-dialog');dialog.setAttribute('aria-label','Mermaidのビジュアル編集')
  const header=el('div','diagram-header'),heading=el('h2','','Mermaidのビジュアル編集'),actions=el('div','diagram-actions')
  const status=el('p','diagram-status');status.setAttribute('role','status')
  const body=el('div','diagram-body'),palette=el('aside','diagram-palette'),center=el('div','diagram-center'),inspector=el('aside','diagram-inspector')
  const viewport=el('div','diagram-viewport'),canvas=el('div','diagram-canvas'),wires=svg('svg',{class:'diagram-wires',width:1800,height:1200})
  const preview=el('div','diagram-layout-preview');preview.hidden=true
  const codePanel=el('details','diagram-code-panel'),summary=el('summary','','コードとカスタムコード'),full=el('textarea'),custom=el('textarea')
  full.setAttribute('aria-label','Mermaidコード');custom.setAttribute('aria-label','カスタムコード');full.spellcheck=custom.spellcheck=false
  const make=(label,run,glyph)=>{const b=el('button','',label);b.type='button';b.onclick=run;if(glyph){b.replaceChildren(icon(glyph));b.setAttribute('aria-label',label);b.title=label}return b}
  const snapshot=()=>JSON.stringify(model)
  function checkpoint(){history.push(snapshot());if(history.length>80)history.shift();future=[];dirty=true;dialog.dataset.dirty='true'}
  async function closeEditor(){
    if(busy)return
    if(dirty){try{await commit(diagramCode(model));dirty=false;dialog.dataset.dirty='false'}catch(error){status.textContent='ページに反映できません: '+error.message;return}}
    dialog.close()
  }
  const close=make('閉じる',closeEditor);close.className='settings-primary'
  const update=make('自動配置',()=>layout())
  const undo=make('元に戻す',()=>{if(history.length){future.push(snapshot());model=JSON.parse(history.pop());dirty=true;dialog.dataset.dirty='true';selected=null;draw();renderCards()}},'back')
  const redo=make('やり直す',()=>{if(future.length){history.push(snapshot());model=JSON.parse(future.pop());dirty=true;dialog.dataset.dirty='true';selected=null;draw();renderCards()}},'next')
  actions.append(undo,redo,update,close);header.append(heading,actions)
  const direction=el('select');direction.setAttribute('aria-label','図の方向');for(const [value,label] of [['TD','上から下'],['LR','左から右'],['BT','下から上'],['RL','右から左']]){const opt=el('option','',label);opt.value=value;direction.append(opt)}direction.value=model.direction;direction.onchange=()=>{checkpoint();model.direction=direction.value;sync()}
  const kindSelect=el('select');kindSelect.setAttribute('aria-label','図の種類')
  for(const [id,label] of diagramCatalog){const option=el('option','',label);option.value=id;kindSelect.append(option)}
  kindSelect.value=diagramKind(source)?.[0]||'flowchart'
  kindSelect.onchange=()=>{if(diagramCode(model).trim()&& !confirm('図の種類を変更し、見本から作り直しますか？現在の図は「元に戻す」で戻せます。')){kindSelect.value=diagramKind(diagramCode(model))?.[0]||'flowchart';return}checkpoint();model=parseDiagram(diagramCatalog.find(item=>item[0]===kindSelect.value)[2]);selected=null;draw();renderCards()}
  const search=el('input');search.type='search';search.placeholder='部品を検索';search.setAttribute('aria-label','部品を検索')
  palette.append(el('strong','','図の種類'),kindSelect,search,el('strong','','部品'),el('p','','部品を追加して右側で編集'),direction)
  search.oninput=()=>{for(const button of palette.querySelectorAll('.diagram-shape-button,.diagram-part'))button.hidden=!button.textContent.toLowerCase().includes(search.value.toLowerCase())}

  const shapeGrid=el('div','diagram-shape-grid');palette.append(shapeGrid)
  for(const [kind,[label]] of Object.entries(shapes)){
    const button=make(label,()=>addNode(kind,100+(model.nodes.length%4)*280,80+Math.floor(model.nodes.length/4)*180));button.draggable=true;button.dataset.shape=kind;button.ondragstart=e=>e.dataTransfer.setData('application/x-potion-shape',kind);button.className='diagram-shape-button';const sample=el('span','diagram-node',kind==='label'?'テキスト':label);sample.dataset.shape=kind;button.replaceChildren(sample,el('small','',label));shapeGrid.append(button)
  }
  const connect=make('線でつなぐ',()=>{connecting=!connecting;connectFrom=null;connect.setAttribute('aria-pressed',String(connecting));status.textContent=connecting?'接続元、接続先の順にブロックを押してください。':''})
  const edgeKind=el('select');edgeKind.setAttribute('aria-label','線の種類');for(const [value,label] of [['-->','矢印'],['---','線'],['-.->','点線矢印'],['==>','太い矢印'],['<-->','双方向']]){const option=el('option','',label);option.value=value;edgeKind.append(option)}
  palette.append(el('strong','','接続'),connect,edgeKind)
  const tools=el('div','diagram-canvas-tools'),scale=el('span','','100%')
  const resize=delta=>{zoom=Math.max(.4,Math.min(1.8,zoom+delta));canvas.style.transform=`scale(${zoom})`;scale.textContent=Math.round(zoom*100)+'%'}
  tools.append(make('縮小',()=>resize(-.1),'minus'),scale,make('拡大',()=>resize(.1),'plus'),make('全体を表示',()=>{zoom=1;resize(Math.min(viewport.clientWidth/parseFloat(canvas.style.width||'1800'),viewport.clientHeight/parseFloat(canvas.style.height||'1200'))-1)}))
  let previewMode=false
  const toggle=el('div','diagram-toggle');toggle.setAttribute('role','tablist');toggle.setAttribute('aria-label','図の表示')
  const editMode=make('編集',()=>setMode(false)),previewModeButton=make('プレビュー',()=>setMode(true))
  for(const b of [editMode,previewModeButton])b.setAttribute('role','tab')
  toggle.append(editMode,previewModeButton);tools.append(toggle)
  function setMode(value){previewMode=value;sync();if(value)renderPreview()}

  canvas.append(wires);viewport.append(canvas);center.append(tools,viewport,preview)
  codePanel.append(summary,el('label','','全体コード（「コードを反映」で部品へ読込み）'),full,make('コードを反映',()=>{checkpoint();model=parseDiagram(full.value);selected=null;draw();renderCards();status.textContent=model.flow?'コードを読み込みました。':'この図種はコードと描画結果で編集できます。'}),el('label','','カスタムコード（既存の複雑な構文も保持します）'),custom)
  custom.onchange=()=>{checkpoint();model.custom=custom.value;sync()}
  const cards=el('div','diagram-statement-list');center.insertBefore(cards,preview)
  const parts=el('div','diagram-parts');palette.append(parts)
  function uniquePart(code){
    const existing=diagramCode(model),declared=[...code.matchAll(/(?:participant|actor|class|state|requirement|functionalRequirement|performanceRequirement|interfaceRequirement|physicalRequirement|designConstraint|element|group|service|junction)\s+(\w+)|(?:Person(?:_Ext)?|System(?:Db|Queue)?(?:_Ext)?|Container(?:Db)?|Component|Deployment_Node|System_Boundary)\((\w+)/g)].map(m=>m[1]||m[2])
    for(const id of new Set(declared)){if(!new RegExp('\\b'+id+'\\b').test(existing))continue;let n=2;while(new RegExp('\\b'+id+n+'\\b').test(existing))n++;code=code.replace(new RegExp('\\b'+id+'\\b','g'),id+n)}return code
  }
  function renderCards(){
    cards.replaceChildren();parts.replaceChildren()
    const kind=diagramKind(diagramCode(model));kindSelect.value=kind?.[0]||'flowchart'
    for(const [label,code] of kind?.[3]||[]){const b=make(label,()=>{checkpoint();model.custom+=(model.custom?'\n':'')+uniquePart(code);sync();renderCards()});b.className='diagram-part';parts.append(b)}
    // 各行を独立した編集カードにし、既存の未知構文や入れ子も順序通り保持する。
    const lines=model.custom.split('\n')
    lines.forEach((line,index)=>{
      const row=el('div','diagram-statement'),label=el('label','',line.trim().split(/[ :({]/)[0]||'空行'),input=el('input');input.value=line;input.setAttribute('aria-label',`要素 ${index+1}`)
      input.oninput=()=>{checkpoint();lines[index]=input.value;model.custom=lines.join('\n');sync()}
      const remove=make('要素を削除',()=>{checkpoint();lines.splice(index,1);model.custom=lines.join('\n');sync();renderCards()},'trash')
      function properties(){
        inspector.replaceChildren(el('strong','','要素のプロパティ'))
        const fields=[...input.value.matchAll(/"([^"\n]*)"|\[([^\]\n]+)\]|:\s+([^\n]+)$/g)]
        for(const match of fields){
          const value=match[1]??match[2]??match[3],field=el('input');field.value=value;field.setAttribute('aria-label','表示名・値');inspector.append(el('label','','表示名・値'),field)
          field.onchange=()=>{checkpoint();const replacement=match[0].replace(value,field.value);lines[index]=input.value=input.value.slice(0,match.index)+replacement+input.value.slice(match.index+match[0].length);model.custom=lines.join('\n');sync();properties()}
        }
        if(!fields.length)inspector.append(el('p','','左の要素欄で識別子や構文を編集できます。'))
      }
      input.onfocus=properties;row.onclick=properties
      row.append(label,input,remove);cards.append(row)
    })
    search.oninput()
  }
  full.oninput=()=>{checkpoint();model=parseDiagram(full.value);selected=null;custom.value=model.custom;draw();renderCards()}
  center.append(codePanel);body.append(palette,center,inspector);dialog.append(header,body,status);document.body.append(dialog)
  function setBusy(value){busy=value;for(const control of dialog.querySelectorAll('button,input,textarea,select'))control.disabled=value}
  function sync(){
    if(document.activeElement!==full)full.value=diagramCode(model)
    if(document.activeElement!==custom)custom.value=model.custom
    direction.value=model.direction;undo.disabled=!history.length;redo.disabled=!future.length
    direction.hidden=shapeGrid.hidden=connect.hidden=edgeKind.hidden=!model.flow
    viewport.hidden=previewMode||!model.flow;cards.hidden=previewMode||model.flow;preview.hidden=!previewMode
    editMode.setAttribute('aria-selected',String(!previewMode));previewModeButton.setAttribute('aria-selected',String(previewMode));toggle.dataset.mode=previewMode?'preview':'edit'
    update.hidden=!model.flow;palette.inert=false
  }
  function addNode(shape,x,y){if(!model.flow)return;checkpoint();let n=1;while(model.nodes.some(node=>node.id==='P'+n)||new RegExp('\\bP'+n+'\\b').test(model.custom))n++;const node={id:'P'+n,label:shapes[shape][0],shape,x:Math.max(5,Math.min(parseFloat(canvas.style.width||'1800')-160,x)),y:Math.max(5,Math.min(parseFloat(canvas.style.height||'1200')-100,y))};model.nodes.push(node);selected={type:'node',id:node.id};draw()}
  canvas.ondragover=e=>{if(e.dataTransfer.types.includes('application/x-potion-shape'))e.preventDefault()}
  canvas.ondrop=e=>{const shape=e.dataTransfer.getData('application/x-potion-shape');if(!shapes[shape])return;e.preventDefault();const r=canvas.getBoundingClientRect();addNode(shape,(e.clientX-r.left)/zoom,(e.clientY-r.top)/zoom)}
  function connectNode(id){if(!connectFrom){connectFrom=id;status.textContent='接続先を選んでください。';return}checkpoint();model.edges.push({id:crypto.randomUUID(),from:connectFrom,to:id,kind:edgeKind.value,label:''});connectFrom=null;status.textContent='接続しました。';draw()}
  function drawWires(){
    wires.replaceChildren();const defs=svg('defs'),marker=svg('marker',{id:'diagram-arrow',viewBox:'0 0 10 10',refX:9,refY:5,markerWidth:7,markerHeight:7,orient:'auto-start-reverse'});marker.append(svg('path',{d:'M 0 0 L 10 5 L 0 10 z',fill:'currentColor'}));defs.append(marker);wires.append(defs)
    for(const edge of model.edges){const from=model.nodes.find(n=>n.id===edge.from),to=model.nodes.find(n=>n.id===edge.to);if(!from||!to)continue
      const fw=['circle','double'].includes(from.shape)?100:150,tw=['circle','double'].includes(to.shape)?100:150
      const x1=from.x+fw/2,y1=from.y+36,x2=to.x+tw/2,y2=to.y+36,dx=x2-x1,dy=y2-y1
      const start=Math.min(.4,(fw/2+6)/(Math.abs(dx)||.001),42/(Math.abs(dy)||.001)),end=Math.min(.4,(tw/2+9)/(Math.abs(dx)||.001),45/(Math.abs(dy)||.001))
      const attrs={x1:x1+dx*start,y1:y1+dy*start,x2:x2-dx*end,y2:y2-dy*end,stroke:'currentColor','stroke-width':edge.kind==='==>'?4:2,'data-id':edge.id}
      if(edge.kind!=='---')attrs['marker-end']='url(#diagram-arrow)';if(edge.kind==='<-->')attrs['marker-start']='url(#diagram-arrow)';if(edge.kind==='-.->')attrs['stroke-dasharray']='6 5'
      const line=from.id===to.id?svg('path',{d:`M ${x1+fw/2} ${y1} C ${x1+fw+60} ${y1-100}, ${x1-fw-60} ${y1-100}, ${x1-fw/2} ${y1}`,fill:'none',stroke:'currentColor','stroke-width':2,'marker-end':'url(#diagram-arrow)'}):svg('line',attrs);line.style.pointerEvents='stroke';line.style.cursor='pointer';line.onclick=()=>{selected={type:'edge',id:edge.id};inspect()};wires.append(line)
      if(edge.label){const text=svg('text',{x:(x1+x2)/2,y:(y1+y2)/2-8,'text-anchor':'middle',fill:'currentColor'});text.textContent=edge.label;text.style.pointerEvents='all';text.onclick=line.onclick;wires.append(text)}
    }
  }
  function draw(){
    const width=Math.max(1800,...model.nodes.map(n=>n.x+260)),height=Math.max(1200,...model.nodes.map(n=>n.y+180));canvas.style.width=width+'px';canvas.style.height=height+'px';wires.setAttribute('width',width);wires.setAttribute('height',height)
    for(const item of canvas.querySelectorAll('.diagram-node'))item.remove()
    for(const node of model.nodes){const item=make(node.label,()=>{if(connecting)connectNode(node.id);else{selected={type:'node',id:node.id};inspect()}});item.className='diagram-node';item.dataset.id=node.id;item.dataset.shape=node.shape;item.style.left=node.x+'px';item.style.top=node.y+'px';item.title=node.id+' · '+node.label
      item.onpointerdown=e=>{if(connecting||busy||e.button!==0)return;e.preventDefault();selected={type:"node",id:node.id};inspect();const start={x:e.clientX,y:e.clientY,nx:node.x,ny:node.y};let moved=false;item.setPointerCapture(e.pointerId)
        item.onpointermove=event=>{if(!moved&&Math.hypot(event.clientX-start.x,event.clientY-start.y)>3){checkpoint();moved=true}if(!moved)return;node.x=Math.max(5,Math.min(parseFloat(canvas.style.width||'1800')-160,start.nx+(event.clientX-start.x)/zoom));node.y=Math.max(5,Math.min(parseFloat(canvas.style.height||'1200')-100,start.ny+(event.clientY-start.y)/zoom));item.style.left=node.x+'px';item.style.top=node.y+'px';drawWires()}
        const done=()=>{item.onpointermove=item.onpointerup=item.onpointercancel=null;if(moved){for(const other of model.nodes){if(other!==node&&Math.abs(node.x-other.x)<210&&Math.abs(node.y-other.y)<130){node.x=other.x+230}}draw()}};item.onpointerup=item.onpointercancel=done
      };item.onkeydown=e=>{if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();checkpoint();node.x=Math.max(5,Math.min(parseFloat(canvas.style.width||'1800')-160,node.x+(e.key==='ArrowRight'?10:e.key==='ArrowLeft'?-10:0)));node.y=Math.max(5,Math.min(parseFloat(canvas.style.height||'1200')-100,node.y+(e.key==='ArrowDown'?10:e.key==='ArrowUp'?-10:0)));item.style.left=node.x+'px';item.style.top=node.y+'px';drawWires();sync()}}
      canvas.append(item)
    };drawWires();inspect();sync()
  }
  function inspect(){
    inspector.replaceChildren(el('strong','','選択した部品'))
    const collection=selected?.type==='edge'?model.edges:model.nodes,item=collection.find(n=>n.id===selected?.id)
    for(const button of canvas.querySelectorAll('.diagram-node'))button.classList.toggle('selected',selected?.type==='node'&&button.dataset.id===selected.id)
    if(!item){inspector.append(el('p','','部品や線を選ぶと、文字・形・接続先を変更できます。'));return}
    const label=el('input');label.value=item.label;label.setAttribute('aria-label','ラベル');label.oninput=()=>{checkpoint();item.label=label.value;const node=canvas.querySelector(`[data-id="${item.id}"]`);if(selected.type==='node'&&node)node.textContent=item.label;drawWires();sync()};inspector.append(el('label','','ラベル'),label)
    function selectField(title,key,choices){const input=el('select');input.setAttribute('aria-label',title);for(const [value,text] of choices){const option=el('option','',text);option.value=value;input.append(option)}input.value=item[key];input.onchange=()=>{checkpoint();item[key]=input.value;draw()};inspector.append(el('label','',title),input)}
    if(selected.type==='node'){
      inspector.append(el('p','',item.id));selectField('形','shape',Object.entries(shapes).map(([key,[label]])=>[key,label]))
      inspector.append(make('部品を複製',()=>{const copy={...item};addNode(copy.shape,copy.x+30,copy.y+90);model.nodes.at(-1).label=copy.label;draw()}))
    }else{selectField('接続元','from',model.nodes.map(n=>[n.id,n.label]));selectField('接続先','to',model.nodes.map(n=>[n.id,n.label]));selectField('線の種類','kind',[['-->','矢印'],['---','線'],['-.->','点線'],['==>','太線'],['<-->','双方向']])}
    inspector.append(make('削除',()=>{checkpoint();if(selected.type==='node'){model.nodes=model.nodes.filter(n=>n!==item);model.edges=model.edges.filter(e=>e.from!==item.id&&e.to!==item.id)}else model.edges=model.edges.filter(e=>e!==item);selected=null;draw()},'trash'))
  }
  async function renderPreview(){try{preview.innerHTML=await renderDiagram(diagramCode(model));status.textContent='描画しました。'}catch(error){preview.textContent=error.message;status.textContent='コードを確認してください。'}}
  async function layout(initial=false){
    if(busy)return;setBusy(true);status.textContent='配置を更新しています…'
    try{
      const rendered=await renderDiagram(diagramCode(model));preview.innerHTML=rendered
      // Mermaidが算出したSVG上の位置を、手動配置のキャンバスへ戻す。
      const wasHidden=preview.hidden;preview.hidden=false
      const root=preview.querySelector('svg'),origin=root?.getScreenCTM(),inverse=origin?.inverse();let found=0
      if(!initial)checkpoint()
      for(const node of model.nodes){const candidates=[...preview.querySelectorAll('[id], [data-id]')];const element=candidates.find(e=>e.getAttribute('data-id')===node.id||e.id===node.id||e.id.startsWith('flowchart-'+node.id+'-')||e.id.endsWith('-node-'+node.id));if(!element?.getBBox||!inverse)continue;const box=element.getBBox(),matrix=element.getScreenCTM();if(!matrix)continue;const point=new DOMPoint(box.x+box.width/2,box.y+box.height/2).matrixTransform(matrix).matrixTransform(inverse);node.x=Math.max(5,point.x+40);node.y=Math.max(5,point.y+40);found++}
      if(found){for(const node of model.nodes){node.x*=1.5;node.y*=1.6}}
      preview.hidden=wasHidden;draw();status.textContent=found?'Mermaidの描画位置に再配置しました。':'描画結果を表示しました。';sync()
    }catch(error){status.textContent='更新できません: '+error.message}finally{setBusy(false)}
  }
  dialog.onkeydown=e=>{e.stopPropagation();if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();(e.shiftKey?redo:undo).click()}if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();close.click()}}
  dialog.oncancel=e=>{e.preventDefault();closeEditor()};dialog.onclose=()=>dialog.remove()
  draw();renderCards();dialog.showModal();sync()
}
