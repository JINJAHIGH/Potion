// Mermaidは必要になった時に同梱モジュールを読み込む。
let engine,sequence=0,tail=Promise.resolve()
export async function renderDiagram(code){
  if(code.length>60000)throw Error('図は60,000文字以下にしてください。')
  // 図から外部資材・リンク・独自設定を有効にしない。
  if(/%%\{|^---\s*$|^\s*click\s|\b(?:href|img|image)\s*[:(=]|https?:\/\//im.test(code))throw Error('図内の外部参照・クリック操作・設定上書きには対応していません。')
  engine ||= import('./mermaid.js').then(({default:mermaid})=>{mermaid.initialize({startOnLoad:false,securityLevel:'strict',theme:'default',flowchart:{nodeSpacing:50,rankSpacing:56},suppressErrorRendering:true});return mermaid})
  const task=tail.catch(()=>{}).then(async()=>{const mermaid=await engine;return (await mermaid.render('potion-diagram-'+(++sequence),code)).svg})
  tail=task;return task
}

export const shapes={rect:['処理','[',']'],round:['角丸','(',')'],stadium:['開始・終了','([','])'],diamond:['判断','{','}'],circle:['円','((', '))'],double:['二重円','(((', ')))'],subroutine:['サブルーチン','[[',']]'],database:['データベース','[(',')]'],hexagon:['準備','{{','}}'],input:['入出力','[/','/]'],trapezoid:['台形','[/','\\]'],reverse:['逆台形','[\\','/]'],label:['ラベル','[',']']}
export const extraShapes={doc:'書類',docs:'複数書類','notch-rect':'カード','notch-pent':'紙テープ','bow-rect':'格納データ','fr-rect':'複数処理','div-rect':'区切り処理','sl-rect':'手入力',delay:'遅延','h-cyl':'直接記憶','lin-cyl':'ディスク記憶','win-pane':'内部記憶','lin-rect':'注釈付き処理',tri:'抽出','flip-tri':'結合',fork:'分岐・結合',brace:'左注釈','brace-r':'右注釈',braces:'両側注釈','odd':'非対称',flag:'旗','bolt':'通信','cloud':'クラウド','cross-circ':'集約','sm-circ':'開始点','f-circ':'終了点','dbl-circ':'二重円','fr-circ':'停止',text:'テキスト'}
for(const [key,label] of Object.entries(extraShapes))shapes[key]=[label,null,null]
const quote=value=>String(value).replace(/&/g,'#38;').replace(/"/g,'#quot;').replace(/\n/g,'<br/>').replace(/[<>]/g,c=>c==='<'?'#60;':'#62;')
const decode=value=>value.replace(/#quot;/g,'"').replace(/#38;/g,'&').replace(/#60;/g,'<').replace(/#62;/g,'>')
export function diagramCode(model){
  if(!model.flow)return model.custom
  const lines=['flowchart '+model.direction]
  for(const node of model.nodes){const shape=shapes[node.shape]||shapes.rect;lines.push(shape[1]===null?`  ${node.id}@{ shape: ${node.shape}, label: "${quote(node.label)}" }`:`  ${node.id}${shape[1]}"${quote(node.label)}"${shape[2]}`);if(node.shape==='label')lines.push(`  style ${node.id} fill:transparent,stroke:transparent`)}
  for(const edge of model.edges)lines.push(`  ${edge.from} ${edge.kind}${edge.label?'|"'+quote(edge.label)+'"|':''} ${edge.to}`)
  if(model.custom.trim())lines.push(model.custom)
  return lines.join('\n')
}
export function parseDiagram(source){
  if(!source.trim())source='flowchart TD'
  const header=/^\s*(?:flowchart|graph)\s+(TB|TD|BT|LR|RL)\s*;?\s*$/m.exec(source)
  const model={flow:!!header,direction:header?.[1]==='TB'?'TD':header?.[1]||'TD',nodes:[],edges:[],custom:''}
  if(!header){model.custom=source;return model}
  if(/^\s*subgraph\b/m.test(source)){model.custom=source.replace(header[0],'').trim();return model}
  const nodes=new Map(),leftovers=[]
  const add=(id,label=id,shape='rect',defined=false)=>{
    if(!nodes.has(id)){
      // 描画待ちや構文エラーのときも、選択した方向で並べる。
      const vertical=['TD','BT'].includes(model.direction),index=nodes.size
      nodes.set(id,{id,label,shape,x:40+(vertical?Math.floor(index/4):index%4)*230,y:40+(vertical?index%4:Math.floor(index/4))*145})
    }else if(defined||label!==id||shape!=='rect')Object.assign(nodes.get(id),{label,shape})
  }
  function readNode(value){
    const match=/^\s*([A-Za-z_][\w]*)/.exec(value);if(!match||['end','subgraph','style','classDef','class','linkStyle','direction'].includes(match[1]))return null
    const id=match[1],rest=value.slice(match[0].length).trimStart()
    const expanded=/^@\{\s*shape:\s*([\w-]+)(?:,\s*label:\s*"([^"]*)")?\s*\}/.exec(rest)
    if(expanded&&Object.hasOwn(shapes,expanded[1])){
      return {id,label:decode(expanded[2]??id),shape:expanded[1],defined:true,tail:rest.slice(expanded[0].length).trimStart()}
    }
    for(const [shape,[,start,end]] of Object.entries(shapes).filter(([,shape])=>shape[1]!==null).sort((a,b)=>b[1][1].length-a[1][1].length)){
      if(!rest.startsWith(start))continue
      const body=rest.slice(start.length),quoted=body.startsWith('"'),close=quoted?body.indexOf('"'+end,1):body.indexOf(end)
      if(close<0)continue
      const label=body.slice(quoted?1:0,close),tail=body.slice(close+end.length+(quoted?1:0))
      if(!quoted&&/[\[\]{}]/.test(label))continue
      return {id,label:decode(label),shape,defined:true,tail:tail.trimStart()}
    }
    return {id,label:id,shape:'rect',tail:rest}
  }
  // 解釈できない行は一切削除せず、カスタムコード欄へ保持する。
  for(const line of source.replace(header[0],'').split('\n')){
    if(!line.trim())continue
    const first=readNode(line),parsed=first?[first]:[],connections=[];let remaining=first?.tail
    while(remaining){
      const connection=/^(-->|---|==>|-\.->|<-->)\s*(?:\|"?([^|]*?)"?\|\s*)?/.exec(remaining)
      if(!connection)break
      const next=readNode(remaining.slice(connection[0].length));if(!next)break
      connections.push({from:parsed.at(-1).id,to:next.id,kind:connection[1],label:decode(connection[2]||'')});parsed.push(next);remaining=next.tail
    }
    if(first&&(!remaining||remaining===';')){for(const node of parsed)add(node.id,node.label,node.shape,node.defined);for(const edge of connections)model.edges.push({...edge,id:'e'+model.edges.length});continue}
    const edge=/^\s*([A-Za-z_][\w]*)\s*(-->|---|==>|-\.->|<-->)\s*(?:\|"?([^|]*?)"?\|\s*)?([A-Za-z_][\w]*)\s*;?\s*$/.exec(line)
    if(edge){add(edge[1]);add(edge[4]);model.edges.push({id:'e'+model.edges.length,from:edge[1],to:edge[4],kind:edge[2],label:decode(edge[3]||'')});continue}
    let matched=false
    for(const [shape,[,start,end]] of Object.entries(shapes).filter(([,shape])=>shape[1]!==null).sort((a,b)=>b[1][1].length-a[1][1].length)){
      const prefix=/^\s*([A-Za-z_][\w]*)/.exec(line);if(!prefix)continue
      const rest=line.slice(prefix[0].length).trim().replace(/;$/,'').trim()
      if(rest.startsWith(start)&&rest.endsWith(end)){
        let label=rest.slice(start.length,-end.length);if(label.startsWith('"')&&label.endsWith('"'))label=label.slice(1,-1)
        // 複数のノードや接続を含む行を誤って単一ラベルにしない。
        if(/-->|---|==>|-\.->|<-->/.test(label))continue
        add(prefix[1],decode(label),shape);matched=true;break
      }
    }
    if(!matched)leftovers.push(line)
  }
  model.nodes=[...nodes.values()]
  model.custom=leftovers.filter(line=>{const match=/^\s*style\s+(\w+)\s+fill:transparent,stroke:transparent\s*$/.exec(line);if(!match)return true;const node=nodes.get(match[1]);if(!node)return true;node.shape='label';return false}).join('\n');return model
}
