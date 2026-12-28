import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'

const child=spawn(process.env.POTION_PYTHON||'python',['../scripts/test_server.py','--intro',...process.argv.slice(2)],{stdio:['pipe','pipe','inherit']})
let browser
try{
  const {url}=JSON.parse((await once(child.stdout,'data'))[0].toString())
  browser=await chromium.launch({channel:'msedge',headless:true})
  for(const mode of ['light','dark','reduce']){
    const page=await browser.newPage({colorScheme:mode==='dark'?'dark':'light',reducedMotion:mode==='reduce'?'reduce':'no-preference'})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.addInitScript(()=>{
      const observer=new MutationObserver(()=>{
        if(document.querySelector('#opening.playing'))window.began??=performance.now()
        if(window.began&&!document.querySelector('#opening')){
          window.elapsed=performance.now()-window.began
          observer.disconnect()
        }
      })
      observer.observe(document,{childList:true,subtree:true})
    })
    await page.goto(url,{waitUntil:'commit'})
    const layer=page.locator('#opening')
    if(mode!=='reduce'){
      await page.waitForSelector('#opening.playing')
      assert.equal(await layer.evaluate(el=>getComputedStyle(el,'::before').backgroundColor),mode==='dark'?'rgb(0, 0, 0)':'rgb(255, 255, 255)')
      await page.waitForFunction(()=>document.querySelectorAll('.document-tab').length===2)
      assert.equal(await layer.count(),1)
      if(mode==='dark')await page.keyboard.press('Escape')
      else{
        await page.setViewportSize({width:980,height:720})
        await page.waitForFunction(()=>{
          const layer=document.querySelector('#opening')
          const cover=layer?.style.getPropertyValue('--cover')
          if(!cover||Number(cover)>.03)return false
          const canvas=layer.querySelector('canvas').getBoundingClientRect()
          const target=document.querySelector('.brand img').getBoundingClientRect()
          return Math.abs(canvas.left+canvas.width/2-target.left-target.width/2)<20&&
            Math.abs(canvas.top+canvas.height*278/400-target.top-target.height/2)<20
        },null,{timeout:4200})
      }
      await layer.waitFor({state:'detached',timeout:4200})
      const duration=await page.evaluate(()=>window.elapsed)
      if(mode==='light')assert.ok(duration>=2900&&duration<4000)
      else assert.ok(duration<2500)
      console.log(mode,Math.round(duration),'ms')
      if(mode==='light'){
        await page.reload()
        await page.waitForFunction(()=>document.querySelector('#version').textContent)
        assert.equal(await layer.count(),0)
      }
    }else{
      await page.waitForFunction(()=>document.querySelector('#version').textContent)
      assert.equal(await layer.count(),0)
    }
    assert.deepEqual(errors,[])
    await page.close()
  }
}finally{
  await browser?.close()
  child.stdin.end('\n')
}
