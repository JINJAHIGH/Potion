import {isColor,pickColor} from './colors.js'
import {v0 as Node, v9 as Details, v10 as DetailsSummary, v17 as closeHistory} from './vendor.js'
import {icon} from './icons.js'
import {showEmojiPicker} from './emoji.js'
import katex from './katex.js'

export const choices = [
  ['callout','コールアウト','アイコン付きの枠で強調します。','bulb','callout 補足'],
  ...[1,2,3].map(n=>['toggle'+n,'トグル見出し'+n,'見出しの下を折りたたみます。','right','toggle heading'+n+' th'+n]),
  ['equation','数式ブロック','TeX で数式を入力します。','symbols','equation math latex'],
  ['bookmark','Webブックマーク','リンクをカードで表示します。','globe','bookmark リンク'],
  ['breadcrumb','パンくずリスト','現在のページの階層を表示します。','folder','breadcrumb パス'],
  ['attachment','ファイル添付','ファイルをページ内に保存します。','upload','file attachment'],
  ['pdf','PDF埋め込み','PDFをページ内で閲覧します。','file','pdf'],
]
const labels=Object.fromEntries(choices.map(([key,label])=>[key,label]))
export const toneNames=['default','gray','brown','orange','yellow','green','blue','purple','pink','red']
export const colors=[['既定色',null],['グレー','#787774'],['茶色','#9f6b53'],['オレンジ','#d9730d'],['黄色','#b58b00'],['緑','#0f7b6c'],['青','#0b6e99'],['紫','#7952dc'],['ピンク','#ad1a72'],['赤','#d44c47']]
function calloutStyle(attrs,update){
  const dialog=el('dialog','block-dialog callout-style')
  dialog.setAttribute('aria-label','コールアウトの書式')
  const values={ink:attrs.ink,tone:attrs.tone}
  for(const [key,title] of [['ink','文字色'],['tone','背景色']]){
    const row=el('div','tone-row')
    dialog.append(el('strong','',title),row)
    colors.forEach(([label,color],i)=>{
      const name=toneNames[i],button=el('button','',key==='ink'?'A':'')
      button.type='button';button.title=title+'・'+(key==='tone'&&!i?'背景なし':label)
      button.setAttribute('aria-label',button.title)
      button.setAttribute('aria-pressed',String(name===values[key]))
      if(color)button.style.setProperty('--chip',color)
      button.onclick=()=>{
        for(const line of dialog.querySelectorAll('.tone-row')){
          for(const item of line.children)item.setAttribute('aria-pressed','false')
          if(line!==row)line.firstChild.setAttribute('aria-pressed','true')
        }
        values.ink=values.tone='default'
        button.setAttribute('aria-pressed','true');values[key]=name
      }
      row.append(button)
    })
    const choose=el('button','custom-chip','＋')
    choose.type='button'
    choose.title=title+'・カスタム色'
    choose.setAttribute('aria-label',choose.title)
    function show(color){
      choose.style.backgroundColor=color
      choose.setAttribute('aria-pressed','true')
      choose.textContent=''
    }
    if(isColor(values[key]))show(values[key])
    choose.onclick=()=>pickColor(title+'を指定',values[key],color=>{
      for(const b of row.children)b.setAttribute('aria-pressed','false')
      values[key]=color
      show(color)
    })
    row.append(choose)
  }
  const custom=el('label','custom-icon','画像アイコンを選択')
  const input=el('input','')
  input.type='file';input.accept='image/png,image/jpeg';custom.append(input)
  const error=el('small','')
  dialog.append(custom,error)
  const controls=el('div','block-buttons'),cancel=el('button','','キャンセル'),save=el('button','primary','完了')
  cancel.onclick=()=>dialog.close()
  save.onclick=async()=>{
    try{
      save.disabled=true
      if(input.files.length){values.picture=await thumbnail(input.files[0],128);values.icon=''}
      if(dialog.open){update(values);dialog.close()}
    }catch(e){error.textContent=e.message}
    finally{save.disabled=false}
  }
  controls.append(cancel,save);dialog.append(controls)
  dialog.onclose=()=>dialog.remove()
  document.body.append(dialog);dialog.showModal()
}
function el(tag,cls,text){
  const node=document.createElement(tag)
  node.className=cls
  if(text!=null)node.textContent=text
  return node
}
function action(symbol,label,run){
  const b=el('button','block-action')
  b.type='button';b.title=label;b.setAttribute('aria-label',label)
  b.append(icon(symbol));b.onclick=run
  return b
}
function replace({editor,getPos,node},attrs){
  if(editor.isDestroyed||!editor.isEditable)return
  const pos=getPos()
  if(pos==null||editor.state.doc.nodeAt(pos)!==node)return
  editor.view.dispatch(closeHistory(editor.state.tr.setNodeMarkup(pos,undefined,{...node.attrs,...attrs})))
}
// 本文にマークを上書きせず、トグルの矢印、見出し、子ブロックに色を継承する。
export const Toggle=Details.extend({
  addAttributes(){return {...this.parent(),ink:{default:'default'},tone:{default:'default'}}},
  addNodeView(){
    const build=this.parent()
    return ctx=>{
      const view=build(ctx),update=view.update
      function paint({attrs}){
        view.dom.style.color=isColor(attrs.ink)?attrs.ink:colors[toneNames.indexOf(attrs.ink)]?.[1]||''
        view.dom.dataset.tone=attrs.tone
        view.dom.style.backgroundColor=isColor(attrs.tone)?attrs.tone:''
        view.dom.style.setProperty('--toggle-color',colors[toneNames.indexOf(attrs.tone)]?.[1]||'transparent')
      }
      paint(ctx.node)
      view.update=(node,...args)=>{
        if(!update(node,...args))return false
        paint(node)
        return true
      }
      return view
    }
  }
})
const Summary=DetailsSummary.extend({
  addAttributes(){return {level:{default:null,renderHTML:a=>a.level?{'data-level':a.level,role:'heading','aria-level':a.level}:{}}}}
})
const Callout=Node.create({
  name:'callout',group:'block',content:'block+',defining:true,
  addAttributes:()=>({icon:{default:'💡'},picture:{default:'',rendered:false},tone:{default:'gray'},ink:{default:'default'}}),
  renderHTML:({node})=>['aside',{},['span',{},node.attrs.icon],['div',{},0]],
  addNodeView(){return ctx=>{
    const {node,editor}=ctx,dom=el('aside','note-callout'),contentDOM=el('div','callout-body')
    dom.dataset.tone=node.attrs.tone
    if(isColor(node.attrs.tone))dom.style.backgroundColor=node.attrs.tone
    dom.style.color=isColor(node.attrs.ink)?node.attrs.ink:colors[toneNames.indexOf(node.attrs.ink)]?.[1]||'inherit'
    const emoji=el('button','callout-emoji',node.attrs.icon||'＋')
    if(node.attrs.picture){
      const img=el('img','');img.src=node.attrs.picture;img.alt='';emoji.replaceChildren(img)
    }else if(!node.attrs.icon)emoji.classList.add('removed')
    emoji.type='button';emoji.contentEditable='false';emoji.title='アイコンを変更'
    function update(attrs){
      if(!editor.isEditable||editor.isDestroyed||!dom.isConnected)return
      const pos=ctx.getPos()
      if(pos!=null)replace({...ctx,node:editor.state.doc.nodeAt(pos)},attrs)
    }
    emoji.onclick=()=>{if(editor.isEditable)showEmojiPicker(emoji,[],icon=>update({icon,picture:''}))}
    const color=action('font','コールアウトの書式',()=>{if(editor.isEditable)calloutStyle(node.attrs,update)})
    color.classList.add('callout-tone');color.contentEditable='false'
    dom.append(emoji,contentDOM,color)
    return {dom,contentDOM,stopEvent:e=>!contentDOM.contains(e.target)}
  }}
})
function math(target,formula){
  katex.render(formula,target,{output:'mathml',displayMode:true,trust:false,maxExpand:500,maxSize:20,throwOnError:true})
  const result=target.querySelector('math').outerHTML
  if(result.length>131072)throw Error('数式が複雑すぎます。')
  return result
}
async function thumbnail(file,size){
  if(file.size>8*1024**2||!['image/png','image/jpeg'].includes(file.type))throw Error('8MB以下のPNGまたはJPEGを選択してください。')
  const image=await createImageBitmap(file)
  const scale=Math.min(1,size/Math.max(image.width,image.height))
  const canvas=el('canvas','')
  canvas.width=Math.max(1,Math.round(image.width*scale))
  canvas.height=Math.max(1,Math.round(image.height*scale))
  canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height)
  image.close()
  return canvas.toDataURL('image/png')
}
function readFile(file,pdf){
  if(file.size>8*1024**2)throw Error('8MB以下のファイルを選んでください。')
  return new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>{
      const data=reader.result.split(',')[1]
      if(pdf&&!data.startsWith('JVBERi0'))return reject(Error('PDFを選んでください。'))
      resolve({filename:file.name,data})
    }
    reader.onerror=()=>reject(Error('ファイルを読み込めません。'))
    reader.readAsDataURL(file)
  })
}
function edit(kind,current,commit){
  const dialog=el('dialog','block-dialog'),form=el('form','block-form')
  const feedback=el('div','block-feedback'),fields={}
  feedback.setAttribute('role','status')
  form.append(el('strong','',labels[kind]))
  function field(key,label,max,tag='input'){
    const row=el('label','',label),input=el(tag,'')
    input.name=key;input.value=current[key]||'';input.maxLength=max
    fields[key]=input;row.append(input);form.append(row)
    return input
  }
  let file,preview,cover,removeCover
  if(kind==='equation'){
    const input=field('formula','TeX 数式',4096,'textarea')
    input.placeholder='\\frac{a}{b}';input.required=true
    preview=el('div','math-preview');form.append(preview)
    input.oninput=()=>{try{math(preview,input.value);feedback.textContent=''}catch(e){preview.replaceChildren();feedback.textContent=e.message}}
    input.oninput()
    input.onkeydown=e=>{if(!e.isComposing&&e.key==='Enter'&&!e.shiftKey){e.preventDefault();form.requestSubmit()}}
  }else if(kind==='bookmark'){
    const url=field('url','URL',4096)
    url.type='url';url.placeholder='https://';url.required=true
    const fetchButton=el('button','fetch-title','公開サイトからタイトルと説明を取得')
    fetchButton.type='button';form.append(fetchButton)
    fetchButton.onclick=async()=>{
      fetchButton.disabled=true;feedback.textContent='取得中…'
      try{
        const href=address(url.value),result=await window.Note.bookmark(href)
        if(address(url.value)===href){fields.title.value=result.title;fields.description.value=result.description}
        feedback.textContent=''
      }catch{feedback.textContent='取得できませんでした。手入力でも作成できます。'}
      finally{fetchButton.disabled=false}
    }
    field('title','タイトル',300);field('description','説明',800,'textarea')
    const label=el('label','','サムネイル（任意）')
    cover=el('input','');cover.type='file';cover.accept='image/png,image/jpeg'
    label.append(cover);form.append(label)
    if(current.picture){
      removeCover=el('input','');removeCover.type='checkbox'
      const remove=el('label','remove-cover','サムネイルを削除')
      remove.prepend(removeCover);form.append(remove)
    }
  }else{
    file=field('file',current.filename||'ファイルを選択（8MBまで）',255)
    file.type='file';file.required=!current.filename
    if(kind==='pdf')file.accept='application/pdf,.pdf'
  }
  if(kind!=='equation')field('caption','キャプション',500)
  const buttons=el('div','block-buttons'),cancel=el('button','','キャンセル'),save=el('button','primary','完了')
  cancel.type='button';cancel.onclick=()=>dialog.close()
  buttons.append(cancel,save);form.append(feedback,buttons);dialog.append(form)
  form.onsubmit=async e=>{
    e.preventDefault();save.disabled=true
    try{
      const attrs={...current}
      for(const [key,input] of Object.entries(fields))if(key!=='file')attrs[key]=input.value.trim()
      if(kind==='equation'){
        if(attrs.formula.includes('$$'))throw Error('区切りの $$ は不要です。')
        if(!attrs.formula)throw Error('数式を入力してください。')
        attrs.mathml=math(preview,attrs.formula)
      }
      if(kind==='bookmark'){
        attrs.url=address(attrs.url)
        if(removeCover?.checked)attrs.picture=''
        else if(cover.files.length)attrs.picture=await thumbnail(cover.files[0],360)
      }
      if(file?.files.length)Object.assign(attrs,await readFile(file.files[0],kind==='pdf'))
      if(dialog.open){commit(attrs);dialog.close()}
    }catch(error){feedback.textContent=error.message}
    finally{save.disabled=false}
  }
  dialog.onclose=()=>dialog.remove()
  document.body.append(dialog);dialog.showModal()
}
function address(value){
  const url=new URL(value)
  if(!['https:','http:'].includes(url.protocol)||url.username||url.password||url.href.length>4096)
    throw Error('認証情報を含まないHTTPまたはHTTPSのURLを指定してください。')
  return url.href
}

function pdfView(dom,data){
  let job,doc,pageNumber=1,zoom=1,stopped=false,rendering=false
  const bar=el('div','pdf-tools'),viewport=el('div','pdf-viewport'),count=el('span','','準備中…')
  const prev=action('back','前のページ',()=>paint(pageNumber-1,zoom))
  const next=action('next','次のページ',()=>paint(pageNumber+1,zoom))
  const smaller=action('minus','縮小',()=>paint(pageNumber,zoom-.25))
  const larger=action('plus','拡大',()=>paint(pageNumber,zoom+.25))
  bar.append(prev,count,next,smaller,larger);dom.append(bar,viewport)
  async function paint(number,value){
    if(!doc||rendering||stopped||number<1||number>doc.numPages||value<.5||value>3)return
    rendering=true
    try{
      const page=await doc.getPage(number)
      const size=page.getViewport({scale:1})
      const view=page.getViewport({scale:Math.min(1400*value/size.width,3600/Math.max(size.width,size.height))})
      const canvas=el('canvas','')
      canvas.width=view.width;canvas.height=view.height;canvas.style.width=value*100+'%'
      await page.render({canvas,viewport:view}).promise
      if(stopped)return
      viewport.replaceChildren(canvas);viewport.scrollTo(0,0)
      pageNumber=number;zoom=value;count.textContent=number+' / '+doc.numPages
      prev.disabled=number===1;next.disabled=number===doc.numPages
      smaller.disabled=value<=.5;larger.disabled=value>=3
    }catch{count.textContent='表示できません。元のPDFを保存してください。'}
    finally{rendering=false}
  }
  const observer=new IntersectionObserver(async entries=>{
    if(!entries.some(e=>e.isIntersecting))return
    observer.disconnect()
    try{
      const pdf=await import('./pdf.js')
      if(stopped)return
      pdf.GlobalWorkerOptions.workerSrc=new URL('./pdf.worker.js',import.meta.url).href
      job=pdf.getDocument({data:Uint8Array.from(atob(data),c=>c.charCodeAt(0)),useWasm:false,isEvalSupported:false})
      doc=await job.promise;await paint(1,1)
    }catch{count.textContent='PDFを表示できません。元のPDFを保存してください。'}
  })
  observer.observe(dom)
  return ()=>{stopped=true;observer.disconnect();job?.destroy().catch(()=>{})}
}

export function refreshPaths(editor){
  const path=[...(window.Note?.folderPath?.()||[]),editor.state.doc.firstChild.textContent||'無題']
  for(const dom of editor.view.dom.querySelectorAll('.note-breadcrumb')){
    dom.replaceChildren()
    path.forEach((name,index)=>{
      if(index)dom.append(el('span','path-separator','/'))
      if(index===path.length-1)dom.append(el('span','',name))
      else{
        const button=el('button','',name)
        button.onclick=()=>window.Note.revealFolder(index)
        dom.append(button)
      }
    })
  }
}

function atom(name,keys){
  return Node.create({
    name,group:'block',atom:true,
    addAttributes:()=>Object.fromEntries(keys.map(key=>[key,{default:'',rendered:false}])),
    renderHTML:({node:{attrs:a}})=>['div',{},a.filename||a.formula||a.url||''],
    addNodeView(){return ctx=>{
      const {node,editor}=ctx,a=node.attrs,dom=el('div','note-'+name)
      dom.contentEditable='false'
      const view={dom,stopEvent:()=>true,ignoreMutation:()=>true}
      if(name==='breadcrumb'){requestAnimationFrame(()=>{if(!editor.isDestroyed)refreshPaths(editor)});return view}
      const open=()=>{if(editor.isEditable)edit(name,a,attrs=>replace(ctx,attrs))}
      if(name==='equation'){
        const button=el('button','formula')
        button.title='数式を編集';button.onclick=open
        try{math(button,a.formula)}catch{button.textContent=a.formula}
        dom.append(button);return view
      }
      const row=el('div','block-row'),label=el('div','note-card-label')
      if(name==='bookmark'){
        const link=el('a','bookmark-link')
        link.href=address(a.url);link.target='_blank';link.rel='noopener noreferrer'
        label.append(el('strong','',a.title||new URL(a.url).hostname))
        if(a.description)label.append(el('span','',a.description))
        const host=el('small','');host.append(icon('globe'),document.createTextNode(a.url))
        label.append(host);link.append(label)
        if(a.picture){
          const img=el('img','bookmark-cover');img.src=a.picture;img.alt='';link.append(img)
        }
        row.append(link)
      }else{
        row.append(icon('file'))
        const bytes=a.data.length*.75-(a.data.match(/=*$/)[0].length)
        label.append(el('strong','',a.filename),el('small','',bytes<1024?bytes+' B':Math.ceil(bytes/1024)+' KB'))
        row.append(label,action('save','ファイルを保存',()=>{
          const link=el('a','');link.download=a.filename
          link.href='data:'+(name==='pdf'?'application/pdf':'application/octet-stream')+';base64,'+a.data
          link.click()
        }))
      }
      row.append(action('edit','編集',open));dom.append(row)
      if(name==='pdf')view.destroy=pdfView(dom,a.data)
      if(a.caption)dom.append(el('div','block-caption',a.caption))
      return view
    }}
  })
}
export const blockExtensions=[Summary,Callout,atom('breadcrumb',[]),atom('equation',['formula','mathml']),
  atom('bookmark',['url','title','description','caption','picture']),...['attachment','pdf'].map(name=>atom(name,['filename','data','caption']))]

export function insertBlock(editor,kind){
  const {$from}=editor.state.selection
  if(!$from.depth||!$from.parent.isTextblock||$from.parent.type.name==='pageTitle'){
    window.Note.error('本文の段落にカーソルを置いてください。');return
  }
  const pos=$from.before()
  if(kind==='callout')return editor.chain().focus().wrapIn('callout').run()
  if(/^toggle[123]$/.test(kind)){
    const content=[{type:'detailsSummary',attrs:{level:Number(kind.at(-1))},content:$from.parent.toJSON().content},
      {type:'detailsContent',content:[{type:'paragraph'}]}]
    return editor.chain().focus().insertContentAt({from:pos,to:$from.after()},{type:'details',attrs:{open:true},content}).setTextSelection(pos+2).run()
  }
  const doc=editor.state.doc
  const commit=attrs=>{
    if(editor.isDestroyed||!editor.isEditable||window.noteEditor!==editor||editor.state.doc!==doc)throw Error('元のページに戻ってやり直してください。')
    const node={type:kind,attrs}
    const range=$from.parent.content.size?$from.after():{from:pos,to:$from.after()}
    const trailing=$from.after()===doc.content.size
    editor.chain().focus().insertContentAt(range,trailing?[node,{type:'paragraph'}]:node).run()
  }
  if(kind==='breadcrumb')commit({})
  else edit(kind,{},commit)
}
