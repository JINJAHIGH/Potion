// 起動済みの試験サーバーと隔離Edgeを使う。EXE起動とWindowsの転送処理は含めない。
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import path from 'node:path'
import {chromium} from 'playwright'

const server=spawn(process.env.POTION_PYTHON||'python',[path.resolve('../scripts/test_server.py'),'--opening'],
  {stdio:['pipe','pipe','inherit']})
const exited=once(server,'exit')
let browser
try{
  const startup=await Promise.race([once(server.stdout,'data'),exited.then(()=>null)])
  if(!startup)throw Error('起動試験サーバーを開始できませんでした。')
  const {url}=JSON.parse(startup[0])
  browser=await chromium.launch({channel:'msedge',headless:true})
  const page=await browser.newPage()
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  const watching=()=>page.waitForRequest(r=>r.method()==='GET'&&r.url().endsWith('/api/incoming'))
  async function measure(title,command){
    const opened=page.waitForResponse(r=>r.url().endsWith('/api/external-open')&&r.request().postDataJSON().queued)
    const notified=command&&page.waitForResponse(async r=>
      r.url().endsWith('/api/incoming')&&r.ok()&&(await r.json()).pending)
    // 常駐時は要求を入れる指示のパイプ転送時間も含む。
    const start=performance.now()
    const displayed=(async()=>{
      if(command)server.stdin.write(command+'\n')
      else{
        try{await page.goto(url.replace('/#','/?open=1#'))}
        catch{throw Error('起動試験ページを開けませんでした。')}
      }
      await page.waitForFunction(text=>{
        const heading=document.querySelector('#editor .page-title')
        return heading?.textContent===text&&heading.getBoundingClientRect().height>0
      },title)
      return Math.round(performance.now()-start)
    })()
    const [ms,response]=await Promise.all([displayed,opened,notified])
    assert.ok(response.ok())
    if(command==='link'){
      assert.ok((await response.json()).code)
      assert.equal(await page.locator('#editor .tiptap').getAttribute('contenteditable'),'false')
    }else assert.match((await response.json()).filename,/\.md$/)
    console.log('PASS',command||'startup',ms,'ms')
  }
  await Promise.all([watching(),measure('起動時の文書')])
  await Promise.all([watching(),measure('常駐中の文書','file')])
  await measure('リンク先のページ','link')
  assert.deepEqual(errors,[])
}finally{
  await browser?.close()
  server.stdin.end('\n')
  await exited
}
