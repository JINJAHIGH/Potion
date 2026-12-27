// タブごとの変更番号を扱う。保存応答でエディターの本文を更新しない。
export class Autosave {
  constructor(snapshot, send, notify, {idle=1500, interval=10000}={}) {
    Object.assign(this,{snapshot,send,notify,idle,interval})
    this.tail=Promise.resolve();this.enabled=true
  }
  dirty(tab) { return !tab.temporary && tab.change !== tab.committed }
  automatic(tab) { return !tab?.temporary && (tab?.autoSave ?? this.enabled) }
  changed(tab) {
    tab.change++
    tab.dirtySince ||= Date.now()
    tab.lastChange=Date.now()
    this.notify(tab); this.schedule(tab)
  }
  schedule(tab) {
    clearTimeout(tab.timer)
    if(!this.automatic(tab) || tab.transient || tab.deleting || tab.closed || tab.error || !this.dirty(tab)) return
    const delay=Math.max(0,Math.min(this.idle,tab.dirtySince+this.interval-Date.now()))
    tab.timer=setTimeout(()=>this.save(tab).catch(()=>{}),delay)
  }
  save(tab, retry=false) {
    clearTimeout(tab.timer)
    if(tab.pending) return tab.pending
    if(tab.transient || tab.closed || !this.dirty(tab) || (tab.error && !retry)) return Promise.resolve()
    const run=async()=>{
      if(tab.closed || !this.dirty(tab)) return
      const value=this.snapshot(tab.id)
      if(value.composing) { tab.dirtySince=Date.now(); throw Object.assign(Error('文字の変換を確定してから保存してください。'),{composing:true}) }
      const change=tab.change
      tab.saving=true; this.notify(tab)
      const result=await this.send({...value,id:tab.id,revision:tab.revision})
      tab.revision=result.revision; tab.metadata=result.metadata||tab.metadata;tab.committed=change; tab.error=null
      await tab.afterSave?.()
      tab.dirtySince=this.dirty(tab)?Date.now():0
    }
    const task=this.tail.catch(()=>{}).then(run)
    tab.pending=task.catch(error=>{if(!error.composing) tab.error=error; throw error}).finally(()=>{
      tab.pending=null; tab.saving=false; this.notify(tab); this.schedule(tab)
    })
    this.tail=tab.pending.catch(()=>{})
    this.notify(tab)
    return tab.pending
  }
  async flush(tab) {
    do { await this.save(tab,true) } while(this.dirty(tab))
  }
  forget(tab) { clearTimeout(tab.timer); tab.closed=true;this.send.forget?.(tab.id) }
}

export function saveTransport(token,client) {
  let worker, sequence=0
  const requests=new Map(), known=new Map()
  const start=()=>{
    worker=new Worker('save-worker.js')
    worker.onmessage=({data})=>{
      const request=requests.get(data.request); if(!request) return
      requests.delete(data.request)
      data.error?request.reject(Error(data.error)):request.resolve(data.result)
    }
    worker.onerror=()=>{
      for(const request of requests.values()) request.reject(Error('保存処理を開始できません。再試行してください。'))
      requests.clear(); known.clear(); worker.terminate(); worker=null
    }
  }
  const send=value=>new Promise((resolve,reject)=>{
    if(!worker) start()
    const cached=known.get(value.id)||new Set(), fresh={}
    for(const [key,uri] of Object.entries(value.assets)) if(!cached.has(key)) {fresh[key]=uri;cached.add(key)}
    known.set(value.id,cached)
    const request=++sequence; requests.set(request,{resolve,reject})
    // 画像は初回だけ複製。JSON化とfetchは別スレッドで行う。
    try {worker.postMessage({request,token,client,id:value.id,workspace:value.workspace,pageId:value.pageId,revision:value.revision,document:value.document,assets:fresh,used:Object.keys(value.assets)})}
    catch(error){requests.delete(request);known.delete(value.id);reject(error)}
  })
  send.forget=id=>{known.delete(id);worker?.postMessage({forget:id})}
  return send
}
