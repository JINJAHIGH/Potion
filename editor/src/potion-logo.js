// scripts/icon.py の16×16原画を保ち、水面・気泡・コルクだけを別々に動かす。
function part(parent,kind,tag='span'){
  const node=document.createElement(tag)
  node.className=kind
  parent.append(node)
  return node
}

export function logo(size){
  const frame=document.createElement('span')
  frame.className='potion-logo'
  frame.setAttribute('aria-hidden','true')
  frame.style.width=frame.style.height=size+'px'
  for(const name of ['potion-bottle','potion-cork']){
    const image=part(frame,name,'img')
    image.src='potion.png';image.alt='';image.draggable=false
  }
  for(let x=0;x<6;x++){
    const crest=part(frame,'potion-crest')
    crest.style.left=(x+5)*6.25+'%'
    crest.style.animationDelay=(-x*.22)+'s'
  }
  for(let i=0;i<5;i++){
    const bubble=part(frame,'potion-bubble')
    bubble.style.left=(5+i)*6.25+'%'
    bubble.style.animationDelay=-(i*3%5)*.3+'s'
  }
  return frame
}

function restart(node,animation){
  node.classList.remove(animation)
  void node.offsetWidth
  node.classList.add(animation)
}

export function overflow(frame){
  frame.querySelector('.potion-splash')?.remove()
  restart(frame,'uncorked')
  const splash=part(frame,'potion-splash')
  for(let i=0;i<12;i++){
    const drop=part(splash,'potion-drop')
    const distance=(i%2?1:-1)*(17+Math.random()*42),height=26+Math.random()*32
    const frames=[]
    for(let step=0;step<=20;step++){
      const t=step/20,x=Math.round(distance*t),y=Math.round(4*height*t*(t-1)+54*t*t)
      frames.push({transform:'translate('+x+'px,'+y+'px)',opacity:t<.8?1:(1-t)*5})
    }
    drop.animate(frames,{duration:560+i*17,delay:75+(i%4)*38,fill:'forwards'})
  }
  setTimeout(()=>splash.remove(),980)
}

export function unlock(about){
  restart(about,'developer-unlock')
  // 発動直後に別のタブを選ぶと animationend が発生しない場合もある。
  setTimeout(()=>about.classList.remove('developer-unlock'),900)
}
