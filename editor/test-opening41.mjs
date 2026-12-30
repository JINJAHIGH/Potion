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
    if(mode==='light')await page.addInitScript(()=>{
      // 移動要求だけを記録し、試験中のEdge自体は動かさない。
      window.moves=0
      const host=window.chrome.webview=new EventTarget()
      host.postMessage=action=>{if(action==='move')window.moves++}
    })
    async function drag(x,y,distance,button='left'){
      await page.mouse.move(x,y)
      await page.mouse.down({button})
      await page.mouse.move(x+distance,y,{steps:4})
      await page.mouse.up({button})
    }
    await page.addInitScript(()=>{
      const observer=new MutationObserver(()=>{
        if(document.querySelector('#opening.playing'))window.began??=performance.now()
        if(window.began&&!document.querySelector('#opening')){
          window.elapsed=performance.now()-window.began
          window.began=undefined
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
      await page.mouse.click(300,240)
      assert.equal(await layer.count(),1)
      if(mode==='light'){
        await drag(100,100,2)
        await drag(100,100,40,'right')
        assert.equal(await page.evaluate(()=>window.moves),0)
        await drag(100,100,40)
        const canvas=await layer.locator('canvas').boundingBox()
        await drag(canvas.x+canvas.width/2,canvas.y+canvas.height/2,40)
        assert.equal(await page.evaluate(()=>window.moves),2)
        assert.equal(await layer.count(),1)
      }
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
        },null,{timeout:6500})
      }
      await layer.waitFor({state:'detached',timeout:6500})
      const duration=await page.evaluate(()=>window.elapsed)
      if(mode==='light')assert.ok(duration>=4900&&duration<5600)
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
    if(mode!=='dark'){
      await page.waitForFunction(()=>document.querySelectorAll('.document-tab').length===2)
      const active=page.locator('.tab-select[aria-selected=true]')
      const selected=await active.getAttribute('id')
      await page.evaluate(()=>{
        window.previewOrder=[]
        new MutationObserver(records=>{
          for(const record of records){
            for(const node of record.removedNodes)if(node.matches?.('.settings-dialog'))window.previewOrder.push('closed')
            for(const node of record.addedNodes)if(node.id==='opening')window.previewOrder.push('opening')
          }
        }).observe(document.body,{childList:true})
      })
      for(let attempt=0;attempt<2;attempt++){
        await page.locator('#settings').click()
        const dev=page.locator('#settings-tab-6')
        await page.locator('.settings-dialog').waitFor()
        if(!await dev.isVisible()){
          await page.locator('#settings-tab-2').click()
          await page.locator('#about-logo').click({clickCount:10})
        }
        await dev.click()
        await page.locator('#settings-panel-6').getByRole('button',{name:'再生',exact:true}).click()
        await page.waitForSelector('#opening.playing canvas',{timeout:5000})
        assert.deepEqual(await page.evaluate(()=>window.previewOrder.splice(0)),['closed','opening'])
        if(mode==='light'){
          await drag(100,100,40)
          assert.equal(await page.evaluate(()=>window.moves),attempt+1)
        }
        if(attempt)await page.keyboard.press('Escape')
        await layer.waitFor({state:'detached',timeout:6500})
        if(!attempt){
          const elapsed=await page.evaluate(()=>window.elapsed)
          assert.ok(elapsed>=4900&&elapsed<5600)
          console.log('preview',mode,Math.round(elapsed),'ms')
        }
        assert.equal(await active.getAttribute('id'),selected)
        assert.equal(await page.locator('.document-tab').count(),2)
      }
      console.log('PASS',mode,'close before preview, repeat, preserve tabs')
    }
    assert.deepEqual(errors,[])
    await page.close()
  }
}finally{
  await browser?.close()
  child.stdin.end('\n')
}
