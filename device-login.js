// The device record holds only a handle and a non-exportable signing key.
// No Google refresh or access credential is persisted by this module.
const host='https://leaf-folder-reader.jqnets.workers.dev/device/'
const name=()=>'gimmy-trusted:'+new URL('.',location.href).pathname
const encode=v=>btoa(String.fromCharCode(...new Uint8Array(v)))
async function state(action,value){
  const db=await new Promise((resolve,reject)=>{
    const open=indexedDB.open(name(),1)
    open.onupgradeneeded=()=>open.result.createObjectStore('keys')
    open.onsuccess=()=>resolve(open.result)
    open.onerror=()=>reject(Error('此瀏覽器無法記住裝置'))
  })
  try{
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('keys',action==='get'?'readonly':'readwrite')
      const store=tx.objectStore('keys')
      const request=action==='put'?store.put(value,'device'):store[action]('device')
      tx.oncomplete=()=>resolve(request.result)
      tx.onabort=()=>reject(Error('裝置金鑰未能儲存'))
    })
  }finally{db.close()}
}
async function post(op,data){
  let res
  try{
    res=await fetch(host+op,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),
      credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(25000)})
  }catch{throw Error('無法連上登入服務，請重新連線')}
  if(res.ok)return res.json()
  const {error}=await res.json().catch(()=>({}))
  const msg={owner:'請使用書庫擁有者的 Google 帳號',consent:'Google 未授予續期權限，請重新授權或取消勾選',setup:'此網站尚未啟用長效登入'}
  const expired=[401,403].includes(res.status)
  throw Object.assign(Error(msg[error]||(expired?'Google 授權已失效，請再登入一次':'目前無法自動登入，請稍後再試')),{expired})
}
async function prove(device,op){
  const {id,key}=device
  const {nonce}=await post('challenge',{id})
  const data=new TextEncoder().encode(['gimmy-books-v1',op,id,nonce].join(':'))
  const proof=encode(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,data))
  return post(op,{id,nonce,proof})
}
export const remembered=()=>localStorage.getItem(name())==='yes'
export async function forget(){
  if(!remembered())return
  const device=await state('get')
  if(device){
    try{await prove(device,'logout')}
    catch(e){if(!e.expired)throw Error('尚未取消長效登入，請連線後再登出')}
  }
  await state('delete')
  localStorage.removeItem(name())
}
export async function resume(){
  const device=await state('get')
  try{
    if(!device)throw Object.assign(Error('請重新登入此裝置'),{expired:true})
    return (await prove(device,'resume')).access
  }catch(e){
    if(e.expired){await state('delete');localStorage.removeItem(name())}
    throw e
  }
}
export async function register(client_id,scope){
  const code=await new Promise((resolve,reject)=>{
    const failed=()=>reject(Error('尚未完成 Google 授權，請重試'))
    const request=window.google.accounts.oauth2.initCodeClient({
      client_id,scope,include_granted_scopes:false,ux_mode:'popup',select_account:true,
      callback:r=>r.code&&!r.error?resolve(r.code):failed(),error_callback:failed
    })
    request.requestCode()
  })
  const keys=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify'])
  const publicKey=encode(await crypto.subtle.exportKey('raw',keys.publicKey))
  if(remembered())await forget()
  const {id,access}=await post('create',{code,publicKey})
  const device={id,key:keys.privateKey}
  try{
    await state('put',device)
    localStorage.setItem(name(),'yes')
  }catch(e){
    await prove(device,'logout').catch(()=>{})
    throw e
  }
  return access
}
