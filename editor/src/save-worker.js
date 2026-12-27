const cache=new Map()
self.onmessage=async({data})=>{
  if(data.forget){cache.delete(data.forget);return}
  try {
    const assets={...(cache.get(data.id)||{}),...data.assets}; cache.set(data.id,assets)
    const body={client:data.client,id:data.id,revision:data.revision,document:data.document,
      assets:Object.fromEntries(data.used.map(key=>[key,assets[key]]))}
    if(data.workspace)Object.assign(body,{action:'save',workspace:data.workspace,id:data.pageId})
    const response=await fetch(data.workspace?'/api/shared':'/api/save',{method:'POST',headers:{'Content-Type':'application/json','X-Potion-Token':data.token},
      body:JSON.stringify(body),signal:AbortSignal.timeout(data.workspace?130000:30000)})
    const result=await response.json()
    if(!response.ok) throw Error(result.error||'保存できませんでした。')
    self.postMessage({request:data.request,result})
  } catch(error) { self.postMessage({request:data.request,error:error.message||'保存先に接続できません。'}) }
}
