import { register,resume,remembered,forget } from './device-login.js'
// File access is limited to files created or explicitly opened by this OAuth app.
const scope='https://www.googleapis.com/auth/drive.file'
const base='https://www.googleapis.com'
const root=base+'/drive/v3'
const upload=base+'/upload/drive/v3/files'
// Only this deployment has the folder viewer. No URL comes from book metadata.
const scanner='https://leaf-folder-reader.jqnets.workers.dev'
const query=obj=>new URLSearchParams(obj).toString()
export const validID=id=>/^\d+-[\w-]+\.apps\.googleusercontent\.com$/.test(id)
const fileID=id=>{
  if(!/^[\w-]{5,200}$/.test(id))throw Error('雲端檔案編號錯誤')
  return id
}
let script
export function loadGoogle(){
  if(window.google?.accounts?.oauth2)return Promise.resolve()
  return script??=new Promise((resolve,reject)=>{
    const s=document.createElement('script')
    s.src='https://accounts.google.com/gsi/client'
    s.async=true
    s.onload=resolve
    s.onerror=()=>{script=null; reject(Error('無法載入 Google 登入，請確認連線並重新整理'))}
    document.head.append(s)
  })
}
function authorize(clientId,renew=false) {
  if(!validID(clientId))throw Error('請先設定網頁用戶端 ID')
  return new Promise((resolve,reject)=>{
    const oauth=window.google.accounts.oauth2
    const client=oauth.initTokenClient({
      client_id:clientId,scope,include_granted_scopes:false,
      callback:r=>{
        if(!r.access_token || r.error || !oauth.hasGrantedAllScopes(r,scope))
          return reject(Error('尚未授權吉米書房存取自己的 Drive 檔案'))
        resolve(r.access_token)
      },
      error_callback:()=>reject(Error('登入視窗已關閉或遭封鎖，請用瀏覽器重新連結'))
    })
    client.requestAccessToken({prompt:renew?'':'select_account'})
  })
}
async function identity(token){
  const r=await fetch(root+'/about?fields=user(permissionId,emailAddress,displayName)',{
    headers:{Authorization:'Bearer '+token},cache:'no-store',referrerPolicy:'no-referrer'
  })
  if(!r.ok)throw Error('無法開啟 Google Drive。請確認已啟用 Drive API 且授權有效。')
  const {user}=await r.json()
  if(!user?.permissionId)throw Error('無法確認 Google 帳號')
  return user
}
export class Drive {
  #token
  #pending
  #cache=new Map()
  #covers=new Map()
  constructor(clientId,renewDialog,mode='once') {
    this.mode=mode
    this.clientId=clientId
    this.renewDialog=renewDialog
  }
  async login(renew=false,early=false){
    let token
    if(this.mode==='remember'&&!renew)token=await register(this.clientId,scope)
    else if(this.mode==='auto'||renew&&this.mode==='remember'&&remembered())token=await resume()
    else {
      token=await authorize(this.clientId,renew)
      if(!renew&&remembered())await forget()
    }
    // On a fresh connection only, discover index IDs while checking identity.
    // No file contents are fetched until both checks have succeeded.
    const first=!this.user&&!renew
    if(first)this.#token=token
    try{
      // Allow the account's local preview to render while the listing is in flight.
      // Consume rejections even if identity fails first.
      const listing=first?this.list('index3',false):undefined
      listing?.catch(()=>{})
      const [user,files]=await Promise.all([identity(token),early?undefined:listing])
      if(this.user && user.permissionId!==this.user.permissionId)
        throw Error('請使用原本的 Google 帳號，以免把資料寫入其他書庫')
      this.user=user
      this.label=user.emailAddress||user.displayName||'私人帳號'
      this.#token=token
      return early?{listing}:files
    }catch(e){
      if(first)this.#token=undefined
      throw e
    }
  }
  async request(url,options={},retry=true){
    const u=new URL(url)
    const loan=u.origin===scanner&&/^\/loans\/(create|revoke|list)$/.test(u.pathname)&&!u.search&&!u.hash&&options.method==='POST'
    const nas=u.origin===scanner&&/^\/nas\/(pair|disable|status|list|scan|details|read|index|search)$/.test(u.pathname)&&!u.search&&!u.hash&&options.method==='POST'
    const scan=loan||nas||u.origin===scanner && /^\/books(?:\/(?:id|hash)\/[\w-]{6,180})?$/.test(u.pathname)
      && !u.search && !u.hash && !options.method
    if(!scan&&(u.origin!==base || !/^\/(?:upload\/)?drive\/v3\//.test(u.pathname)))
      throw Error('Drive 位址不符，已停止連線')
    const headers={...options.headers,Authorization:'Bearer '+this.#token}
    let res
    try{
      res=await fetch(url,{...options,headers,cache:'no-store',referrerPolicy:'no-referrer',
        ...(scan?{redirect:'error',credentials:'omit'}:{}),
        signal:AbortSignal.timeout(scan||options.body?.size>1e6?600000:90000)})
    }catch{throw Object.assign(Error('Drive 連線中斷，請確認網路後重試'),{network:true})}
    if(res.status===401&&retry){
      if(headers.Authorization==='Bearer '+this.#token){
        this.#pending??=(async()=>{
          if(this.mode!=='once'&&remembered()){
            try{await this.login(true);return}
            catch(e){if(!e.expired)throw e}
          }
          await this.renewDialog(async()=>{
            if(this.mode!=='once')this.mode='remember'
            await this.login(this.mode==='once')
          })
        })().finally(()=>this.#pending=null)
        await this.#pending
      }
      return this.request(url,options,false)
    }
    if(!res.ok) {
      if(scan){
        const {error}=await res.json().catch(()=>({}))
        if(nas){
          const msg=({disconnected:'NAS 目前離線，請確認連接程式已啟動',paired:'已有配對裝置，請先解除',owner:'僅書主本人可以使用 NAS',unavailable:'找不到原書或索引已更新，請重新掃描 NAS'})[error]
          throw Object.assign(Error(msg||'目前無法連線 NAS，請稍後再試'),{status:res.status})
        }
        const msg=({input:'請檢查書名與四位數密碼',date:'請選擇未來一年內的到期時間',setup:'借閱服務尚未啟用',
          owner:'請使用吉米書房書庫的擁有者帳號登入',folder:'找不到「吉米書房」資料夾，請確認名稱和檢視權限',
          removed:loan?'請先確認相同原書位於 Drive「吉米書房」第一層':'原書已移出「吉米書房」或內容有變動，請更新書架',changed:'書檔正在同步，請稍後更新書架',
          viewer:'檢視者連線失敗，請檢查服務帳戶憑證',verify:'無法確認登入狀態，請重新登入',
          config:'唯讀服務的設定尚未就緒',identity:'無法取得 Google 帳號資料，請重新連結',
          signing:'無法使用檢視者憑證，請檢查服務設定',redirect:'Google 要求轉址，已停止傳送認證資料',
          incomplete:'Drive 傳回的清單不完整，請再試一次',drive:'讀取 Drive 書檔失敗，請稍後重試',
          list:'Drive 無法列出書檔，請稍後重試',metadata:'無法核對資料夾或書檔資訊，請稍後重試',
          response:'書檔回應異常，請稍後重試',unavailable:'唯讀服務暫時無法連線',
          size:'單本限 256 MB',client:'登入來源不符，請從吉米書房正式網站登入'})[error]
        const hint=typeof msg==='string'?msg:'讀取「吉米書房」失敗，請稍後重試'
        throw Object.assign(Error(hint+'（'+res.status+'）'),{status:res.status})
      }
      const message=({401:'請重新連結 Google Drive',403:'請檢查 Drive 授權、容量及 API 設定',
        404:'雲端檔案已移動或移除，請更新書架',429:'請稍後再試，Drive 暫時限制請求次數'})[res.status]
      throw Object.assign(Error(message||'Drive 未完成操作，請重新整理後再試'),{status:res.status,network:res.status>=500})
    }
    return res
  }
  async list(kind,retry=true){
    const files=[]
    let pageToken
    do {
      const q="trashed = false and appProperties has { key='leafKind' and value='"+kind+"' }"
      const r=await this.request(root+'/files?'+query({q,spaces:'drive',pageSize:100,
        fields:'nextPageToken,incompleteSearch,files(id,version,appProperties,parents,ownedByMe,shared)',...(pageToken?{pageToken}:{})}),{},retry)
      const page=await r.json()
      if(page.incompleteSearch||!Array.isArray(page.files))throw Error('雲端書庫清單不完整，請稍後重試')
      for(const f of page.files){
        if(!f.ownedByMe||f.shared)throw Error('書庫包含共用的 Drive 項目。請先確認私人存取權。')
        files.push(f)
      }
      pageToken=page.nextPageToken
    }while(pageToken)
    return files
  }
  async directory(){
    if(this.folder)return this.folder
    const entries=await this.list('folder3')
    if(entries.length)this.folder=entries.map(f=>f.id).sort()[0]
    else {
      const res=await this.request(root+'/files?fields=id',{method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({name:'吉米書房・私人書庫',mimeType:'application/vnd.google-apps.folder',
          appProperties:{leafKind:'folder3'}})})
      this.folder=(await res.json()).id
    }
    return fileID(this.folder)
  }
  async upload(blob,name,kind,writer='',replace=''){
    const meta={name,mimeType:blob.type||'application/octet-stream',
      appProperties:{leafKind:kind,...(writer?{writer}:{})}}
    if(!replace)meta.parents=[await this.directory()]
    const url=upload+(replace?'/'+fileID(replace):'')
    const method=replace?'PATCH':'POST'
    const fields='&fields=id,version'
    let res
    if(blob.size>4*1024*1024){
      const init=await this.request(url+'?uploadType=resumable'+fields,{method,headers:{
        'Content-Type':'application/json; charset=UTF-8','X-Upload-Content-Type':meta.mimeType,
        'X-Upload-Content-Length':String(blob.size)},body:JSON.stringify(meta)})
      const dest=init.headers.get('Location')
      if(!dest || !dest.startsWith(upload+'?') && !dest.startsWith(upload+'/'))
        throw Error('無法建立 Drive 上傳工作，請重試')
      res=await this.request(dest,{method:'PUT',headers:{'Content-Type':meta.mimeType},body:blob})
    }else{
      const boundary='leaf_'+crypto.randomUUID()
      const body=new Blob(['--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
        JSON.stringify(meta),'\r\n--'+boundary+'\r\nContent-Type: '+meta.mimeType+'\r\n\r\n',blob,
        '\r\n--'+boundary+'--\r\n'],{type:'multipart/related; boundary='+boundary})
      res=await this.request(url+'?uploadType=multipart'+fields,{method,body})
    }
    return res.json()
  }
  async read(id){
    return (await this.request(root+'/files/'+fileID(id)+'?alt=media')).blob()
  }
  // Cover IDs are immutable. Keep a small LRU of thumbnails only for this login.
  cover(id){
    let pending=this.#covers.get(id)
    if(pending)this.#covers.delete(id)
    else{
      pending=this.read(id)
      const drop=()=>{if(this.#covers.get(id)===pending)this.#covers.delete(id)}
      pending.then(blob=>{if(!blob.size||blob.size>150000)drop()},drop)
    }
    this.#covers.set(id,pending)
    if(this.#covers.size>64)this.#covers.delete(this.#covers.keys().next().value)
    return pending
  }
  async loan(op,item){
    if(!['create','list','revoke'].includes(op))throw Error('無法辨識借閱操作')
    return (await this.request(scanner+'/loans/'+op,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(item)})).json()
  }
  async nas(op,payload={}){
    if(!['status','pair','disable','list','scan','details','read','index','search'].includes(op))throw Error('不支援的 NAS 操作')
    const r=await this.request(scanner+'/nas/'+op,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})
    return op==='read'?r.blob():r.json()
  }
  async quota(){
    const {storageQuota}=await (await this.request(root+'/about?fields=storageQuota(limit,usage)')).json()
    return storageQuota?{capacity:Number(storageQuota.limit)||0,used:Number(storageQuota.usage)||0}:null
  }
  async scanFiles(){
    const {files}=await (await this.request(scanner+'/books')).json()
    if(!Array.isArray(files))throw Error('無法取得書檔清單')
    return files
  }
  async scanRead({id,hash}){
    const key=hash?'hash/'+fileID(hash):'id/'+fileID(id)
    return (await this.request(scanner+'/books/'+key)).blob()
  }
  async backups(){
    const files=await this.list('backup3')
    if(!files.length)return []
    const parent=await this.directory()
    const owned=files.filter(f=>f.parents?.includes(parent))
    this.backupIds=new Set(owned.map(f=>f.id))
    return owned.map(f=>({id:f.id,stamp:f.appProperties.writer}))
  }
  async putBackup(blob,stamp,name){
    return (await this.upload(blob,name,'backup3',stamp)).id
  }
  async dropBackup(id){
    if(this.backupIds?.has(id))await this.trash(id)
  }
  async write(blob,name){
    // Avoid sending a file-supplied MIME type inside the multipart headers.
    const safe=blob.slice(0,blob.size,name.endsWith('.jpg')?'image/jpeg':'application/octet-stream')
    return (await this.upload(safe,name,'asset3')).id
  }
  async trash(id) {
    this.#covers.delete(id)
    await this.request(root+'/files/'+fileID(id),{method:'PATCH',headers:{'Content-Type':'application/json'},body:'{"trashed":true}'})
  }
  async states(initialFiles){
    const files=initialFiles??await this.list('index3')
    // Limit simultaneous reads on phones. Preserve listing order and publish
    // the cache only after the entire snapshot has passed validation.
    const next=new Map(),rows=[]
    const load=async f=>{
      const cache=this.#cache.get(f.id)
      const state=cache&&f.version&&cache.version===f.version?cache.state:
        JSON.parse(await (await this.read(f.id)).text())
      if(state.format!==3||state.writer!==f.appProperties.writer||!Array.isArray(state.entries))
        throw Error('雲端書庫索引格式不符，已停止寫入')
      next.set(f.id,{version:f.version,state})
      return {id:f.id,...state}
    }
    for(let i=0;i<files.length;i+=4)rows.push(...await Promise.all(files.slice(i,i+4).map(load)))
    this.#cache=next
    return rows
  }
  async save(entries,writer,id){
    const body={format:3,writer,entries}
    const blob=new Blob([JSON.stringify(body)],{type:'application/json'})
    const f=await this.upload(blob,'書庫索引-'+writer+'.json','index3',writer,id)
    this.#cache.set(f.id,{version:f.version,state:body})
    return f.id
  }
}
