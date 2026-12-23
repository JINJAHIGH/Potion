/* 見本はローカルで編集し、外部資材を読み込まない。 */
export const diagramCatalog=[
 ['flowchart','フローチャート','flowchart TD\n  A[開始] --> B{確認}\n  B --> C[完了]',[
 ['グループ','subgraph group1[グループ]\n  N1[処理]\nend'],['点線の接続','A -.-> B'],['太線の接続','A ==> B'],['丸印の接続','A --o B'],['バツ印の接続','A --x B']]],
 ['sequenceDiagram','シーケンス図','sequenceDiagram\n  participant A as 利用者\n  participant B as システム\n  A->>B: 要求\n  B-->>A: 応答',[
 ['参加者','participant C as 参加者'],['アクター','actor C as 担当者'],['メッセージ','A->>B: メッセージ'],['応答','B-->>A: 応答'],['ノート','Note over A,B: 説明'],['条件分岐','alt 条件\n  A->>B: 成功\nelse その他\n  B-->>A: 失敗\nend'],['繰り返し','loop 繰り返し\n  A->>B: 処理\nend'],['並列','par 処理1\n  A->>B: 処理\nand 処理2\n  B->>A: 処理\nend'],['アクティベーション','activate B\nB-->>A: 応答\ndeactivate B'],['任意処理','opt 条件\n  A->>B: 処理\nend'],['中断','break 中断条件\n  B-->>A: 中断\nend']]],
 ['classDiagram','クラス図','classDiagram\n  class Item {\n    +String name\n    +save()\n  }\n  class Order\n  Order --> Item',[
 ['クラス','class NewClass {\n  +String name\n  +run()\n}'],['継承','Item <|-- Child'],['コンポジション','Order *-- Item'],['集約','Order o-- Item'],['依存','Order ..> Item'],['実装','Item <|.. Implementation'],['関連','Order --> Item'],['リンク','Order -- Item'],['注釈','note for Item "説明"']]],
 ['stateDiagram-v2','状態図','stateDiagram-v2\n  [*] --> Ready\n  Ready --> Done: 実行\n  Done --> [*]',[
 ['状態','state "新しい状態" as NewState'],['遷移','Ready --> Done: 条件'],['複合状態','state Group {\n  [*] --> Inner\n  Inner --> [*]\n}'],['分岐','state Check <<choice>>\nReady --> Check\nCheck --> Done: 成功'],['ノート','note right of Ready: 説明']]],
 ['erDiagram','ER図','erDiagram\n  CUSTOMER {\n    int id PK\n    string name\n  }\n  CUSTOMER ||--o{ ORDER : orders\n  ORDER {\n    int id PK\n    int customer_id FK\n  }',[
 ['エンティティ','ENTITY {\n  int id PK\n  string name\n}'],['1対多','CUSTOMER ||--o{ ORDER : owns'],['多対多','CUSTOMER }o--o{ ORDER : relates'],['1対1','CUSTOMER ||--|| ORDER : has'],['非識別関係','CUSTOMER ||..o{ ORDER : refers']]],
 ['gantt','ガントチャート','gantt\n  title 計画\n  dateFormat YYYY-MM-DD\n  section 開発\n  設計 :a1, 2026-01-01, 3d\n  実装 :a2, after a1, 5d',[
 ['セクション','section 新しい工程'],['タスク','新しい作業 :a3, after a2, 2d'],['マイルストーン','完了 :milestone, m1, after a2, 0d'],['完了した作業','完了作業 :done, a4, 2026-01-01, 1d'],['重要な作業','重要作業 :crit, a5, after a2, 2d']]],
 ['journey','ジャーニー図','journey\n  title 利用の流れ\n  section 開始\n    開く: 5: 利用者\n    入力: 3: 利用者\n  section 完了\n    保存: 5: システム',[
 ['セクション','section 新しい場面'],['行動・満足度','新しい行動: 4: 利用者']]],
 ['gitGraph','Gitグラフ','gitGraph\n  commit\n  branch develop\n  checkout develop\n  commit\n  checkout main\n  merge develop',[
 ['コミット','commit'],['名前付きコミット','commit id: "変更"'],['ブランチ','branch feature'],['切替','checkout feature'],['マージ','merge feature'],['タグ','commit tag: "v1"']]],
 ['pie','円グラフ','pie title 内訳\n  "項目A" : 40\n  "項目B" : 60', [['項目','"新しい項目" : 20']]],
 ['requirementDiagram','要件図','requirementDiagram\n  requirement req1 {\n    id: 1\n    text: "要件"\n    risk: low\n    verifymethod: test\n  }\n  element app {\n    type: system\n  }\n  app - satisfies -> req1',[
 ...['requirement','functionalRequirement','performanceRequirement','interfaceRequirement','physicalRequirement','designConstraint'].map((type,i)=>[['要件','機能要件','性能要件','インターフェース要件','物理要件','設計制約'][i],`${type} req2 {\n  id: 2\n  text: "新しい要件"\n  risk: medium\n  verifymethod: inspection\n}`]),
 ...['satisfies','verifies','traces','contains','derives','refines','copies'].map(type=>[type,`app - ${type} -> req1`])]],
 ['C4Context','C4 コンテキスト','C4Context\n  Person(user, "利用者")\n  System(app, "システム")\n  Rel(user, app, "利用")',[
 ['利用者','Person(person2, "担当者")'],['外部利用者','Person_Ext(person2, "外部担当者")'],['システム','System(system2, "システム")'],['外部システム','System_Ext(system2, "外部システム")'],['データベース','SystemDb(db, "データベース")'],['キュー','SystemQueue(queue, "キュー")'],['境界','System_Boundary(boundary1, "境界") {\n  System(inner, "内部システム")\n}'],['関係','Rel(user, app, "利用")']]],
 ['C4Container','C4 コンテナ','C4Container\n  Container(app, "アプリ", "Python")\n  ContainerDb(db, "DB", "SQL")\n  Rel(app, db, "読み書き")', [['コンテナ','Container(service2, "サービス", "Python")'],['DB','ContainerDb(db2, "DB", "SQL")']]],
 ['C4Component','C4 コンポーネント','C4Component\n  Component(api, "API", "Python")\n  Component(store, "保存", "Python")\n  Rel(api, store, "呼出")', [['コンポーネント','Component(part, "部品", "Python")']]],
 ['C4Dynamic','C4 動的構成','C4Dynamic\n  Container(app, "アプリ", "Python")\n  ContainerDb(db, "DB", "SQL")\n  Rel(app, db, "要求")', [['関係','Rel(db, app, "応答")']]],
 ['C4Deployment','C4 配置','C4Deployment\n  Deployment_Node(server, "サーバー", "Windows") {\n    Container(app, "アプリ", "Python")\n  }', [['配置ノード','Deployment_Node(server2, "サーバー", "Windows") {\n  Container(app2, "アプリ", "Python")\n}']]],
 ['architecture-beta','アーキテクチャ図','architecture-beta\n  group api(cloud)[API]\n  service app(server)[App] in api\n  service db(database)[Database] in api\n  app:R -- L:db',[
 ['グループ','group group2(cloud)[Group]'],...['server','database','disk','cloud','internet'].map(type=>[type,`service node2(${type})[Service] in api`]),['接続','app:B -- T:db'],['接合点','junction junction1 in api']]],
 ['mindmap','マインドマップ','mindmap\n  root((テーマ))\n    項目A\n      詳細\n    項目B', [['枝','    新しい項目'],['子の枝','      詳細']]],
 ['timeline','タイムライン','timeline\n  title 計画\n  2026 : 開始\n  2027 : 完了', [['時点','2028 : 次の計画'],['区分','section 新しい期間']]],
 ['quadrantChart','四象限図','quadrantChart\n  x-axis Low --> High\n  y-axis Low --> High\n  quadrant-1 優先\n  quadrant-2 検討\n  quadrant-3 保留\n  quadrant-4 改善\n  Item: [0.6, 0.7]', [['項目','New: [0.3, 0.5]']]],
 ['xychart-beta','XYチャート','xychart-beta\n  x-axis [Jan, Feb, Mar]\n  y-axis "値" 0 --> 100\n  bar [30, 60, 80]', [['棒グラフ','bar [20, 40, 60]'],['折線','line [40, 50, 70]']]],
 ['sankey-beta','サンキー図','sankey-beta\nA,B,10\nA,C,20\nB,D,10\nC,D,20', [['流量','A,D,5']]],
 ['block-beta','ブロック図','block-beta\n  columns 3\n  A["開始"] B["処理"] C["終了"]\n  A --> B\n  B --> C', [['部品','D["部品"]'],['空白','space'],['接続','A --> C']]],
 ['packet-beta','パケット図','packet-beta\n  0-7: "Header"\n  8-31: "Data"', [['フィールド','32-63: "Payload"']]],
 ['kanban','カンバン','kanban\n  todo[未着手]\n    task1[作業1]\n  done[完了]\n    task2[作業2]', [['列','  next[次の列]'],['カード','    task3[新しい作業]']]],
 ['radar-beta','レーダーチャート','radar-beta\n  axis a["品質"], b["速度"], c["費用"]\n  curve x["計画"]{80, 60, 70}\n  max 100', [['系列','curve y["実績"]{70, 80, 60}']]],
 ['treemap-beta','ツリーマップ','treemap-beta\n"分類A"\n  "項目1": 30\n  "項目2": 70', [['分類','"分類B"'],['項目','  "新しい項目": 20']]],
]
export function diagramKind(source){const first=source.trim().split(/\s/)[0];return diagramCatalog.find(item=>item[0]===first)||diagramCatalog.find(item=>item[0].replace('-beta','')===first)||(first==='graph'?diagramCatalog[0]:null)}
export function partExample(kind,code){
 let context=kind[2]
 if(kind[0]==='gitGraph'&&/^(checkout|merge) feature/.test(code))context+='\nbranch feature\ncheckout feature\ncommit\ncheckout main'
 if(kind[0]==='gantt'&&/^section /.test(code))code+='\n作業 :sample, 2026-01-01, 2d'
 if(kind[0]==='journey'&&/^section /.test(code))code+='\n行動: 4: 利用者'
 if(kind[0]==='treemap-beta'&&/^"分類/.test(code))code+='\n  "項目": 20'
 return context+'\n'+code
}
