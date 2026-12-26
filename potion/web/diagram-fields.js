// 図のプロパティと元の行を対応付ける。未解釈の行は変更しない。
export const relations={
  sequenceDiagram:{'->>':'メッセージ','-->>':'応答','->':'実線','-->':'点線','-x':'中断','-)':'非同期'},
  classDiagram:{'-->':'関連','<|--':'継承','*--':'コンポジション','o--':'集約','..>':'依存','<|..':'実装','--':'リンク'},
  erDiagram:{'||--o{':'1対多','}o--o{':'多対多','||--||':'1対1','||..o{':'非識別関係'},
  'stateDiagram-v2':{'-->':'遷移'},
  requirementDiagram:{satisfies:'充足',verifies:'検証',traces:'追跡',contains:'包含',derives:'派生',refines:'詳細化',copies:'複製'},
  'architecture-beta':{'--':'接続','-->':'矢印'},
  'block-beta':{'-->':'矢印','---':'線'},
}
for(const name of ['Context','Container','Component','Dynamic','Deployment'])relations['C4'+name]={Rel:'関係'}
const c4Types={
  Person:'利用者',Person_Ext:'外部利用者',System:'システム',System_Ext:'外部システム',
  SystemDb:'データベース',SystemQueue:'キュー',Container:'コンテナ',ContainerDb:'データベース',
  Component:'コンポーネント',Deployment_Node:'配置ノード',System_Boundary:'システム境界'
}
const archIcons={server:'サーバー',database:'データベース',disk:'ディスク',cloud:'クラウド',internet:'インターネット'}
const portNames={L:'左',R:'右',T:'上',B:'下'}
const classAccess={'+':'公開','-':'非公開','#':'保護','~':'パッケージ'}
const tags={'':'通常',done:'完了',active:'進行中',crit:'重要',milestone:'マイルストーン'}
const reqTypes={requirement:'要件',functionalRequirement:'機能要件',performanceRequirement:'性能要件',interfaceRequirement:'インターフェース要件',physicalRequirement:'物理要件',designConstraint:'設計制約',element:'要素'}
const requirementFields={id:'番号',text:'内容',risk:'リスク',verifymethod:'検証方法',type:'種類'}
const values={
  'リスク':{low:'低',medium:'中',high:'高'},
  '検証方法':{test:'試験',analysis:'分析',inspection:'検査',demonstration:'実演'},
  '接続元の辺':portNames,'接続先の辺':portNames,'アイコン':archIcons,'公開範囲':classAccess,
  '表示':{participant:'参加者',actor:'アクター'},'進捗':tags,
  'キー':{'':'なし',PK:'主キー',FK:'外部キー',UK:'一意キー'}
}

const unquote=value=>value.replace(/^"(.+)"$/,'$1')
export function serializeField(kind,field){
  const {name,value}=field
  if(!value)return ''
  const quoted=kind==='xychart-beta'&&name.startsWith('項目')||
    kind==='gitGraph'&&['名前','ブランチ'].includes(name)||
    kind==='requirementDiagram'&&['名前','接続元','接続先','種類','番号','内容'].includes(name)
  const text=quoted&&!/^[a-zA-Z0-9_.-]+$/.test(value)?'"'+value+'"':value
  return (field.prefix||'')+text+(field.suffix||'')
}

export function diagramLines(source,kind){
  const lines=source.split('\n')
  // 1行に複数のブロックがある見本も、個別に選択・移動できる単位にする。
  if(kind==='block-beta')return lines.flatMap(line=>{
    if(!/^\s*(?:\w+\["[^"]*"\]\s*){2,}$/.test(line))return [line]
    return line.match(/\w+\["[^"]*"\]/g).map(value=>'  '+value)
  })
  // 接続だけで宣言された参加者や状態にも、表示名を編集するための行を用意。
  if(!['stateDiagram-v2','sequenceDiagram'].includes(kind)||source.includes('{'))return lines
  const state=kind==='stateDiagram-v2',seen=new Set(),refs=new Set()
  for(const line of lines){
    const m=line.match(/^\s*(?:state\s+(?:"[^"]+"\s+as\s+)?|actor\s+|participant\s+)(\w+)/)
    if(m)seen.add(m[1])
    const link=line.match(/^\s*(\w+|\[\*\])\s*--?[>x)]+[+-]?\s*(\w+|\[\*\])/)
    if(link)for(const id of link.slice(1))if(id!=='[*]')refs.add(id)
  }
  const declarations=[...refs].filter(id=>!seen.has(id)).map(id=>state?'  state "'+id+'" as '+id:'  participant '+id+' as '+id)
  const header=lines.findIndex(line=>line.trim().startsWith(kind))
  if(header!==-1)lines.splice(header+1,0,...declarations)
  return lines
}

export function readRows(lines,kind){
  const rows=[],graph=relations[kind]
  let plots=0,commits=0,task=0,previous=[],section=null
  lines.forEach((line,index)=>{
    const text=line.trim(),indent=line.search(/\S/)
    if(!text||text.startsWith('%%')||text==='}'||text==='end')return
    const row={index,fields:[],title:'',keys:[],indent,original:line,section}
    function field(name,m,i,options){
      const span=m.indices[i]
      if(!span)return
      const numeric=['値','満足度','流量','最小','最大','列数','X','Y','日数','上限'].includes(name)
      const type=numeric?'number':name==='開始日'?'date':'text'
      const raw=m[i]
      const value=['xychart-beta','requirementDiagram','gitGraph'].includes(kind)?unquote(raw):raw
      row.fields.push({name,value,start:span[0],end:span[1],type,options:options||values[name]})
    }
    function match(title,re,names,keys){
      const m=re.exec(line)
      if(!m)return null
      row.title=title
      names.forEach((name,i)=>{if(name)field(name,m,i+1,name==='線の種類'?graph:null)})
      if(keys)row.keys=keys(m)
      return m
    }
    function node(id){row.id=id;row.node=true}
    function edge(m){
      if(!m)return
      row.edge=true
      const type=row.fields.find(f=>f.name==='線の種類')
      if(type)row.title=graph?.[type.value]||row.title
    }
    function cells(title,re,prefix,numeric=false){
      row.title=title
      let i=0
      for(const m of line.matchAll(re)){
        field(prefix+(++i),m,1)
        if(numeric)row.fields.at(-1).type='number'
      }
    }

    if(/^\s*pie(?:\s|$)/.test(line)){
      if(!match('タイトル',/^\s*pie(?:\s+showData)?\s+title\s+(.+)$/d,['タイトル']))return
      row.locked=true
    }else if(match('タイトル',/^\s*title\s+(.+)$/d,['タイトル']))row.locked=true
    else if(match('区分',/^\s*section\s+(.+)$/d,['区分名'],m=>['s:'+m[1]])){
      row.container='section';section=row.index
    }else if(index===0||text===kind||text===kind?.replace('-beta',''))return
    else if(kind==='pie'){
      if(match('扇形',/^\s*"([^"]*)"\s*:\s*([\d.]+)\s*(?:%%.*)?$/d,['項目名','値'],m=>['slice:'+m[1]]))row.slice=true
    }else if(kind==='sequenceDiagram'){
      const p=match('参加者',/^\s*(participant|actor)\s+(\S+)(?:\s+as\s+(.+))?\s*$/d,['表示',null,'表示名'],m=>['p:'+m[2]])
      if(p){
        node(p[2]);row.title=values['表示'][p[1]]
        if(!p[3])row.fields.push({name:'表示名',value:'',start:line.length,end:line.length,prefix:' as '})
      }else if(!match('ノート',/^\s*Note\b.*?:\s*(.+)$/di,['内容'])&&!match('条件',/^\s*(?:alt|opt|else|loop|break|par|and)\s+(.+)$/d,['条件'])){
        edge(match('メッセージ',/^\s*([\w]+)\s*(--?>>?|--?x|--?\))\s*[-+]?([\w]+)\s*:\s*(.*)$/d,['接続元','線の種類','接続先','メッセージ'],m=>['m:'+m[1]+'>'+m[3]]))
      }
    }else if(['classDiagram','erDiagram','stateDiagram-v2'].includes(kind)){
      const label=match('状態',/^\s*state\s+"([^"]*)"\s+as\s+(\w+)/d,['表示名'],m=>['n:'+m[2]])
      if(label)node(label[2])
      else if(match('注釈',/^\s*note\s+(?:for|right of|left of)\s+(\w+)(?:\s*:\s*|\s+)"?([^"]+)"?$/d,['接続先','内容']))row.note=true
      else {
        const def=match(kind==='classDiagram'?'クラス':kind==='erDiagram'?'エンティティ':'状態',/^\s*(?:(?:class|state)\s+)?([\w\u0080-\uffff]+)\s*(?:\{|<<choice>>|$)/d,['名前'],m=>['n:'+m[1]])
        if(def){node(def[1]);row.rename=true}
        else{
          const link=match('関連',/^\s*([\w\u0080-\uffff]+|\[\*\])\s*([<|o*.\-:>{}]+)\s*([\w\u0080-\uffff]+|\[\*\])(?:\s*:\s*(.*))?$/d,['接続元','線の種類','接続先','ラベル'],m=>['e:'+m[1]+'>'+m[3]])
          if(link){
            edge(link)
            if(link[4]===undefined&&kind!=='erDiagram')row.fields.push({name:'ラベル',start:line.length,end:line.length,value:'',prefix:': '})
          }else if(kind==='erDiagram'){
            const attr=match('属性',/^\s*(\S+)\s+(\S+)(?:\s+(PK|UK|FK))?\s*$/d,['種類','名前','キー'])
            if(attr&&!attr[3])row.fields.push({name:'キー',start:line.length,end:line.length,value:'',prefix:' ',options:values['キー']})
          }else if(kind==='classDiagram'){
            match('メソッド',/^\s*([+\-#~])(\w+)\((.*?)\)\s*$/d,['公開範囲','名前','引数'])||
            match('属性',/^\s*([+\-#~])(\S+)\s+(.+)$/d,['公開範囲','種類','名前'])
          }
        }
      }
    }else if(kind==='gantt'){
      const work=match('作業',/^\s*([^:]+?)\s*:\s*(?:(done|crit|active|milestone),\s*)?(\w+),\s*([^,]+),\s*(\d+)d\s*$/d,['作業名','進捗',null,null,'日数'],m=>['t:'+m[3]])
      if(work){
        row.task=work[3]
        const begin=work.indices[3][0]
        if(!work[2])row.fields.push({name:'進捗',value:'',start:begin,end:begin,options:tags,suffix:', '})
        else{
          row.fields.find(f=>f.name==='進捗').end=begin
          row.fields.find(f=>f.name==='進捗').suffix=', '
          if(work[2]==='milestone')row.title='マイルストーン'
        }
        if(work[4].startsWith('after '))field('先行作業',work,4,Object.fromEntries(previous))
        else field('開始日',work,4)
        previous.push(['after '+work[3],work[1]])
        row.fields.sort((a,b)=>a.start-b.start)
      }else match('作業',/^\s*([^:]+?)\s*:\s*([^,]+),\s*([^,]+)$/d,['作業名','開始','期間'])
    }else if(kind==='journey'){
      if(match('行動',/^\s*([^:]+?)\s*:\s*(\d+)\s*:\s*(.+)$/d,['行動名','満足度','担当者']))row.keys=['t:'+(++task)]
    }else if(kind==='gitGraph'){
      if(/^commit\b/.test(text)){
        if(!match('コミット',/^\s*commit.*?(?:id|tag):\s*"([^"]*)"/d,['表示名'])&&text==='commit'){
          row.title='コミット'
          row.fields.push({name:'表示名',value:'',start:line.length,end:line.length,prefix:' id: "',suffix:'"'})
        }
        row.keys=['c#'+(++commits)]
      }else if(match('ブランチ',/^\s*branch\s+("[^"]+"|\S+)/d,['名前'],m=>['b:'+unquote(m[1])])){row.rename=true;row.locked=true}
      else match(text.startsWith('merge')?'マージ':'切替',/^\s*(?:merge|checkout)\s+("[^"]+"|\S+)/d,['ブランチ'])
    }else if(kind==='requirementDiagram'){
      const req=match('要件',/^\s*(\w+)\s+("[^"]+"|\w+)\s*\{/d,[null,'名前'],m=>[(m[1]==='element'?'element:':'requirement:')+unquote(m[2])])
      if(req){row.rename=true;node(unquote(req[2]));row.title=reqTypes[req[1]]||'要件'}
      else if(!match('属性',/^\s*(\w+):\s*("[^"]*"|[^"]*)$/d,[null,requirementFields[text.split(':')[0]]||'属性']))
        edge(match('関連',/^\s*("[^"]+"|\w+)\s+-\s+(\w+)\s+->\s+("[^"]+"|\w+)$/d,['接続元','線の種類','接続先'],m=>['relation:'+unquote(m[1])+'->'+unquote(m[3])]))
    }else if(kind?.startsWith('C4')){
      const rel=match('関係',/^\s*Rel\w*\((\w+),\s*(\w+),\s*"([^"]*)"/d,['接続元','接続先','ラベル'],m=>['rel:'+m[1]+'->'+m[2]])
      if(rel)edge(rel)
      else{
        const part=match('部品',/^\s*(\w+)\((\w+),\s*"([^"]*)"(?:,\s*"([^"]*)")?/d,[null,null,'表示名','種類'],m=>['element:'+m[2],'boundary:'+m[2]])
        if(part){node(part[2]);row.title=c4Types[part[1]]||'部品'}
      }
    }else if(kind==='architecture-beta'){
      const part=match('部品',/^\s*(group|service)\s+(\w+)\((\w+)\)\[([^\]]+)\]/d,[null,null,'アイコン','ラベル'],m=>[m[1]+':'+m[2]])
      if(part){row.id=part[2];row.title=part[1]==='group'?'グループ':archIcons[part[3]]||'サービス';row.node=part[1]==='service'}
      else if(!match('接合点',/^\s*junction\s+(\w+)/d,['名前'],m=>['junction:'+m[1]]))edge(match('接続',/^\s*(\w+):([TBLR])\s*(<?-->?)\s*([TBLR]):(\w+)/d,['接続元','接続元の辺','線の種類','接続先の辺','接続先'],m=>['edge:'+m[1]+'->'+m[5]]))
    }else if(kind==='mindmap'){
      match('枝',/^\s*(\w+)[\[({]+(.+?)[\])}]+\s*$/d,[null,'ラベル'],m=>['n:'+m[1]])||
      match('枝',/^\s*(.+)$/d,['ラベル'],m=>['n:'+m[1]])
      if(!rows.length){row.locked=true;row.title='中心テーマ'}
      row.container='indent'
    }else if(kind==='timeline'){
      match('時点',/^\s*([^:]+?)\s*:\s*(.+)$/d,['時点','出来事'])
    }else if(kind==='quadrantChart'){
      match('座標',/^\s*([^:]+?)\s*:\s*\[([\d.]+),\s*([\d.]+)\]/d,['項目名','X','Y'],m=>['pt:'+m[1]])||
      match('四象限',/^\s*quadrant-(\d)\s+(.+)$/d,[null,'表示名'],m=>['q:'+m[1]])||
      match('軸',/^\s*([xy])-axis\s+(.+?)\s+-->\s+(.+)$/d,[null,'開始','終点'],m=>['ax:'+m[1],'ax:'+m[1]+'/end'])
      row.locked=row.title!=='座標'
    }else if(kind==='xychart-beta'){
      if(/^(bar|line)\s+\[/.test(text)){
        cells(text.startsWith('bar')?'棒グラフ':'折れ線',/(-?[\d.]+)/gd,'値',true)
        row.keys=['plot:'+(++plots)];row.series=true
      }else if(/^x-axis\s+\[/.test(text)){
        cells('横軸',/[\[,]\s*([^,\]]+)/gd,'項目');row.keys=['x-axis'];row.locked=true
      }else if(match('縦軸',/^\s*y-axis\s+"([^"]*)"\s+(-?[\d.]+)\s+-->\s+(-?[\d.]+)/d,['名前','最小','最大'],()=>['y-axis']))row.locked=true
    }else if(kind==='sankey-beta'){
      match('流量',/^\s*([^,]+),([^,]+),([\d.]+)$/d,['接続元','接続先','流量'],m=>['link:'+m[1]+'->'+m[2]])
    }else if(kind==='block-beta'||kind==='kanban'){
      const part=match('ブロック',/^\s*(\w+)\["?([^"\]]+)"?\]/d,[null,'表示名'],m=>[(kind==='kanban'?'n:':'block:')+m[1]])
      if(part){
        if(kind==='kanban'){
          row.title=indent<=lines.find(l=>/^\s*\w+\[/.test(l)).search(/\S/)?'列':'カード'
          if(row.title==='列')row.container='indent'
        }else node(part[1])
      }else if(!match('列数',/^\s*columns\s+(\d+)/d,['列数']))edge(match('接続',/^\s*(\w+)\s*(-->|---)\s*(\w+)/d,['接続元','線の種類','接続先'],m=>['edge:'+m[1]+'->'+m[3]]))
    }else if(kind==='packet-beta'){
      const part=match('フィールド',/^\s*(\d+)-(\d+):\s*"([^"]*)"/d,[null,null,'表示名'],m=>['field:'+m[1]+'-'+m[2]])
      if(part)row.bits=Number(part[2])-Number(part[1])+1
    }else if(kind==='radar-beta'){
      if(text.startsWith('axis ')){
        row.title='軸';row.locked=true
        for(const m of line.matchAll(/(\w+)\["([^"]*)"\]/gd)){row.keys.push('axis:'+m[1]);field('名前',m,2)}
      }else if(match('系列',/^\s*curve\s+(\w+)\["([^"]*)"\]/d,[null,'系列名'],m=>['curve:'+m[1]])){
        cells('系列',/[{,]\s*(-?[\d.]+)/gd,'値',true);row.series=true
      }else if(match('上限',/^\s*max\s+(\d+)/d,['上限']))row.locked=true
    }else if(kind==='treemap-beta'){
      if(!match('項目',/^\s*"([^"]+)"\s*:\s*([\d.]+)/d,['項目名','値'])&&match('分類',/^\s*"([^"]+)"/d,['分類名'],m=>['node:'+m[1]]))row.container='indent'
    }
    if(!row.fields.length)return
    if(line.endsWith('{'))row.container='braces'
    row.primary=Math.max(0,row.fields.findIndex(f=>['表示名','ラベル','メッセージ','項目名','名前','系列名','作業名'].includes(f.name)))
    rows.push(row)
  })
  const ids=Object.fromEntries(rows.filter(r=>r.node).map(r=>[r.id,r.fields[r.primary].value||r.id]))
  if(kind==='stateDiagram-v2')ids['[*]']='開始・終了'
  const branches={main:'main',...Object.fromEntries(rows.filter(r=>r.title==='ブランチ').map(r=>[r.fields[0].value,r.fields[0].value]))}
  for(const row of rows){
    for(const f of row.fields){
      if(graph&&['接続元','接続先'].includes(f.name)&&Object.hasOwn(ids,f.value))f.options=ids
      if(f.name==='ブランチ')f.options=branches
    }
    row.end=row.index
    if(row.container==='braces'){
      let depth=1
      while(depth&&row.end<lines.length-1){
        const line=lines[++row.end].trim()
        if(line.endsWith('{'))depth++
        if(line==='}')depth--
      }
      if(depth)row.locked=true
    }else if(row.container){
      while(row.end<lines.length-1){
        const next=lines[row.end+1]
        if(row.container==='section'?next.trim().startsWith('section '):next.search(/\S/)<=row.indent)break
        row.end++
      }
    }
  }
  return rows
}
