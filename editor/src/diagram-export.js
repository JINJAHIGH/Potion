import {renderDiagram} from './diagrams.js'

const maxImageBytes=8*1024*1024

function dataUrl(blob){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(reader.result)
    reader.onerror=()=>reject(Error('画像を読み取れませんでした。'))
    reader.readAsDataURL(blob)
  })
}

async function rasterize(source,format){
  // プレビューの倍率やスクロール位置、前回の描画結果には依存しない。
  await document.fonts.ready
  const template=document.createElement('template')
  template.innerHTML=await renderDiagram(source)
  const svg=template.content.querySelector('svg')
  const box=svg?.viewBox.baseVal
  if(!box||!(box.width>0&&box.height>0))throw Error('画像にできる図がありません。')
  const width=box.width+16,height=box.height+16
  svg.setAttribute('viewBox',[box.x-8,box.y-8,width,height].join(' '))
  svg.style.maxWidth='none'
  const mime='image/'+format
  let scale=Math.min(2,8192/width,8192/height,Math.sqrt(16000000/(width*height)))
  const canvas=document.createElement('canvas')
  try{
    for(let attempt=0;attempt<3;attempt++){
      canvas.width=Math.max(1,Math.floor(width*scale))
      canvas.height=Math.max(1,Math.floor(height*scale))
      svg.setAttribute('width',canvas.width)
      svg.setAttribute('height',canvas.height)
      // HTMLラベルの名前空間を含むSVGを画像として読み込む。外部の変換サービスは使わない。
      const image=new Image()
      image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(svg))
      await image.decode()
      const ctx=canvas.getContext('2d')
      if(!ctx)throw Error('画像を作成できませんでした。')
      ctx.fillStyle='#fff'
      ctx.fillRect(0,0,canvas.width,canvas.height)
      ctx.drawImage(image,0,0,canvas.width,canvas.height)
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,mime,.95))
      if(!blob||blob.type!==mime)throw Error('選択した画像形式に変換できませんでした。')
      if(blob.size<=maxImageBytes)return dataUrl(blob)
      scale*=.8*Math.sqrt(maxImageBytes/blob.size)
    }
    throw Error('画像が8MBを超えています。図を分割してから書き出してください。')
  }finally{
    canvas.width=canvas.height=0
  }
}

export async function exportDiagram(source,api){
  if(!source.trim()||source.length>60000)throw Error('図のコードを1〜60,000文字で入力してください。')
  const target=await api('diagram-export',{action:'choose'})
  if(target.cancelled)return target
  const {ticket,format}=target
  let data=source
  if(format!=='mermaid'){
    try{
      data=await rasterize(source,format)
    }catch(error){
      await api('diagram-export',{action:'cancel',ticket}).catch(()=>{})
      if(error instanceof DOMException)throw Error('画像に変換できません。図の内容やサイズを確認してください。')
      throw error
    }
  }
  return api('diagram-export',{action:'save',ticket,data})
}
