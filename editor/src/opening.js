// 座標は瓶の中心からの距離。紙の折り返しと白い記号で種類を区別する。
const files=[
  [-176,-94,'#4188e9','M-10 -6h12 M-10 2h20 M-10 10h16'],
  [176,-94,'#ec617e','M-11 11V-7H1 M10 -2v13h-21l8-9 5 5 4-4 4 5'],
  [-94,-153,'#28b88f','M-10 -6h20v18h-20z M-10 0h20 M-10 6h20 M-3 -6v18'],
  [94,-153,'#f19a39','M-10 10V4 M-2 10V-6 M6 10V0'],
  [0,-178,'#9766db','M-6 -4l-7 7 7 7 M6 -4l7 7-7 7 M2 -8l-4 22']
].map(([x,y,color,path])=>({x,y,color,glyph:new Path2D(path)}))
const paper=new Path2D('M-15 -25H6L21 -10V19Q21 25 15 25H-15Q-21 25 -21 19V-19Q-21 -25 -15 -25Z')
const fold=new Path2D('M6 -25V-15Q6 -10 11 -10H21Z')
const drop=new Path2D('M0 -18C-3 -10 -12 -3 -12 4A12 12 0 0 0 12 4C12 -3 3 -10 0 -18Z')
const shine=new Path2D('M-6 2q-2 4 2 7')
export const openingSeconds=5
const interval=195
const phase=(t,start,duration)=>Math.max(0,Math.min(1,(t-start)/duration))
const smooth=p=>p*p*(3-2*p)
const pop=p=>1+(p-1)**2*(2.8*p-1)

function ingredient(ctx,file,time,i){
  const t=time-i*interval
  const morph=smooth(phase(t,520,230)),fall=phase(t,720,430)
  if(time<=i*75||fall===1)return
  ctx.save()
  // 瓶口までに横移動を終え、直前の水面で雫を吸収する。
  const targetY=54-i*9
  ctx.translate(file.x*(1-smooth(Math.min(1,fall*1.7))),file.y+(targetY-file.y)*fall**2)
  const scale=pop(phase(time,i*75,300))*(1-.45*fall**2)*(1-phase(fall,.95,.05))
  ctx.scale(scale,scale)
  ctx.rotate(file.x*.0014*(1-morph))
  ctx.fillStyle=file.color
  ctx.strokeStyle='white'
  ctx.lineJoin=ctx.lineCap='round'
  ctx.lineWidth=3
  if(morph<1){
    ctx.save()
    ctx.scale(1-morph,1-morph)
    ctx.fill(paper)
    ctx.stroke(file.glyph)
    ctx.fillStyle='#ffffff80'
    ctx.fill(fold)
    ctx.restore()
  }
  if(morph>0){
    ctx.scale(morph,morph)
    ctx.fill(drop)
    ctx.stroke(shine)
  }
  ctx.restore()
}

// 原画の液体部分だけを水面より上で消し、ガラスの反射と輪郭は残す。
function bottle(ctx,img,t){
  const level=files.reduce((sum,_,i)=>sum+smooth(phase(t,1135+i*interval,125)),0)
  ctx.save()
  ctx.translate(-72,-72)
  ctx.drawImage(img,0,12,48,36,0,36,144,108)
  const surface=Math.round((14-level)*9)
  for(const [i,[x,w]] of [[5,6],[5,7],[5,7],[4,8],[5,6]].entries()){
    const y=(9+i)*9
    if(surface>y)ctx.clearRect(x*9,y,w*9,Math.min(9,surface-y))
  }
  if(t>=2010){
    const close=phase(t,2010,270)
    const bounce=Math.sin(Math.PI*phase(t,2280,135))
    ctx.drawImage(img,0,0,48,12,0,Math.round(-126*(1-close**2)-6*bounce),144,36)
  }
  ctx.restore()
  const burst=phase(t,2270,300)
  if(burst>0&&burst<1){
    ctx.fillStyle='#efb849'
    for(const [x,y] of [[-62,-51],[66,-29],[42,-75]]){
      const r=Math.sin(Math.PI*burst)*10
      ctx.save()
      ctx.translate(x*(.85+.35*burst),y-16*burst)
      ctx.fillRect(-r,-2,2*r,4);ctx.fillRect(-2,-r,4,2*r)
      ctx.restore()
    }
  }
}

export function replayOpening(){
  if(document.getElementById('opening'))return
  const layer=document.createElement('div')
  layer.id='opening'
  layer.className='manual'
  layer.setAttribute('aria-hidden','true')
  document.body.prepend(layer)
  return prepareOpening(true).play()
}

export function prepareOpening(enabled){
  const layer=document.getElementById('opening'),img=document.querySelector('.brand img')
  const reduced=matchMedia('(prefers-reduced-motion: reduce)')
  // 明示的なプレビューだけは自動再生の設定を変更せずに再生する。
  const manual=layer.classList.contains('manual')
  const suppressed=()=>!manual&&(reduced.matches||document.body.classList.contains('no-motion'))
  let frame,started
  let timeout=setTimeout(stop,6000)
  function stop(){
    clearTimeout(timeout)
    cancelAnimationFrame(frame)
    layer.remove()
    window.removeEventListener('keydown',stop,true)
    window.removeEventListener('pagehide',stop)
  }
  if(!enabled||suppressed())stop()
  else{
    layer.onpointerdown=event=>event.preventDefault()
    window.addEventListener('keydown',stop,true)
    window.addEventListener('pagehide',stop)
  }
  async function play(){
    if(!layer.isConnected||suppressed())return stop()
    try{await img.decode()}catch{return stop()}
    if(!layer.isConnected)return
    const canvas=document.createElement('canvas')
    canvas.width=480;canvas.height=400
    const ctx=canvas.getContext('2d')
    if(!ctx)return stop()
    ctx.imageSmoothingEnabled=false
    ctx.translate(240,278)
    layer.append(canvas)
    clearTimeout(timeout)
    timeout=setTimeout(stop,openingSeconds*1000+1000)
    layer.classList.add('playing')
    function draw(now){
      started??=now
      const progress=(now-started)/(openingSeconds*1000)
      if(progress>=1||suppressed())return stop()
      // 各場面の配分を保ち、元の3秒の時間軸に換算する。
      const t=progress*3000
      ctx.clearRect(-240,-278,480,400)
      bottle(ctx,img,t)
      files.forEach((file,i)=>ingredient(ctx,file,t,i))
      const travel=smooth(phase(t,2430,570))
      const fit=Math.min(1,innerWidth/480,innerHeight/400)
      let x=0,y=70*fit,scale=fit*pop(phase(t,0,360))
      if(travel){
        let rect=img.getBoundingClientRect()
        if(!rect.width||rect.right<=0)rect=document.getElementById('sidebar-toggle').getBoundingClientRect()
        x=(rect.left+rect.width/2-innerWidth/2)*travel
        y+=(rect.top+rect.height/2-innerHeight/2-y)*travel-48*fit*Math.sin(Math.PI*travel)
        scale+=(rect.width/144-scale)*travel
        layer.style.setProperty('--cover',1-travel)
      }
      canvas.style.transform='translate('+x+'px,'+y+'px) scale('+scale+')'
      frame=requestAnimationFrame(draw)
    }
    frame=requestAnimationFrame(draw)
  }
  return {play,stop}
}
