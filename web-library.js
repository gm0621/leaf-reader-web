import { remembered,forget } from './device-login.js'
import { organizeShelf } from './organizer.js'
import { extra } from './library-model.js'
import { vault,daily,recycle,recover,checkpoint } from './vault.js'
import { $,toast,el,button } from './common.js'
import { journal,activityChange,progressRecord } from './journal.js'
import { Drive,loadGoogle,validID } from './drive.js'
import { categories,reviewChanges,bookTopics } from './classify.js'
import { digest } from './import.js'
import { collections,editCollections } from './collections.js'
import { Offline,accountKey,isEnabled,lastAccount,preference,launchCache } from './offline.js'
import { settings,syncCenter } from './center.js'

// Each device writes a separate change index. Per-record clocks merge different
// notes, categories and positions independently without rewriting another index.
const prefix='leaf3:'+new URL('.',location.href).pathname
const lockName=prefix+'write'
const localLabel='此裝置'
const failure=(status,message,data)=>Object.assign(Error(message),{status,data})
let shelf
const openDevice=()=>new Promise((resolve,reject)=>{
  const req=indexedDB.open(prefix,1)
  req.onupgradeneeded=()=>req.result.createObjectStore('library')
  req.onsuccess=()=>resolve(req.result)
  req.onerror=()=>reject(req.error)
})
class Device {
  local=true
  label=localLabel
  async open(){this.db=await openDevice()}
  async #op(op,key,value){
    return new Promise((resolve,reject)=>{
      const txn=this.db.transaction('library',op==='get'?'readonly':'readwrite')
      const store=txn.objectStore('library')
      const req=op==='put'?store.put(value,key):store[op](key)
      txn.oncomplete=()=>resolve(req.result)
      txn.onabort=()=>reject(Error('此裝置儲存失敗，請檢查可用空間'))
    })
  }
  async states(){
    const entries=await this.#op('get','index')||[]
    return [{id:'index',writer:'device',entries}]
  }
  async save(entries){await this.#op('put','index',entries);return 'index'}
  async read(id){
    const b=await this.#op('get',id)
    if(b?.bytes instanceof ArrayBuffer)return new Blob([b.bytes],{type:b.type})
    if(!(b instanceof Blob))throw Error('本機書檔不存在')
    return b
  }
  async assetIds(){return new Set(await this.#op('getAllKeys'))}
  async backups(){
    const keys=await this.#op('getAllKeys')
    return keys.filter(k=>k.startsWith('backup3:')).map(id=>({id,stamp:id.split(':')[1]}))
  }
  async putBackup(blob,stamp){
    const id='backup3:'+stamp+':'+crypto.randomUUID()
    await this.#op('put',id,{bytes:await blob.arrayBuffer(),type:blob.type})
    return id
  }
  async dropBackup(id){if(id.startsWith('backup3:'))await this.trash(id)}
  async write(blob){
    const id='asset-'+crypto.randomUUID()
    // Some WebKit storage modes reject Blob records but accept ArrayBuffers.
    await this.#op('put',id,{bytes:await blob.arrayBuffer(),type:blob.type})
    return id
  }
  trash(id){return this.#op('delete',id)}
}
function writerID(){
  if(!navigator.locks)return crypto.randomUUID()
  const key=prefix+'writer'
  let id=localStorage.getItem(key)
  if(!/^[0-9a-f-]{36}$/.test(id)){id=crypto.randomUUID();localStorage.setItem(key,id)}
  return id
}
const token=row=>row?row[0]+':'+row[1]:0
const newer=(a,b)=>!b||a[0]>b[0]||a[0]===b[0]&&a[1]>b[1]
export class Shelf{
  constructor(store,initialFiles){
    this.store=store
    this.initialFiles=initialFiles
    this.writer=store.local?'device':writerID()
    this.records=new Map()
    this.own=new Map()
    this.clock=0
    this.queue=Promise.resolve()
    this.localWrites=Promise.resolve()
  }
  async sync(initialFiles,quiet=false){
    if(this.cache)await this.cache.reload()
    this.disconnected=!!this.store.offline||!!this.cache&&!navigator.onLine
    if(this.disconnected){this.cache.paint();return}
    try{
      await this.pull(initialFiles)
      if(this.cache?.pending.size)await this.cache.flush(this,quiet)
      this.lastSync=Date.now()
      this.syncError=''
      await daily(this).catch(e=>{this.vaultError=e.message})
      this.cache?.paint()
    }catch(e){
      this.syncError=e.message
      if(!this.cache||!e.network)throw e
      this.disconnected=true
      if(!this.records.size)await this.cache.restore(this)
      this.cache.paint()
    }
  }
  async pull(initialFiles){
    const states=await this.store.states(await initialFiles)
    // Drive listings can lag a successful write. Retain acknowledged rows and
    // tombstones in this session until a newer row replaces them.
    const next=new Map(this.records),own=new Map(this.own)
    for(const state of states){
      if(state.writer===this.writer)this.index=state.id
      for(const [key,value] of state.entries){
        if(typeof key!=='string'||!Array.isArray(value)||!Number.isSafeInteger(value[0])||value[1]!==state.writer)
          throw Error('書庫索引異常，暫停同步')
        this.clock=Math.max(this.clock,value[0])
        if(state.writer===this.writer&&newer(value,own.get(key)))own.set(key,value)
        if(newer(value,next.get(key)))next.set(key,value)
      }
    }
    this.own=own
    this.records=next
  }
  async commit(changes){
    const own=new Map(this.own)
    for(const [key,value] of changes)own.set(key,[++this.clock,this.writer,value])
    let id
    try{id=await this.store.save([...own],this.writer,this.index)}
    catch(e){this.syncError=e.message;throw e}
    this.lastSync=Date.now()
    this.syncError=''
    this.own=own;this.index=id
    for(const [key] of changes)this.records.set(key,own.get(key))
  }
  bookList(){
    return [...this.records.keys()].filter(k=>k.startsWith('book/')).map(k=>this.book(k.slice(5))).filter(Boolean)
  }
  async remember(books,collections){
    if(!this.launch||this.disconnected)return
    try{
      await this.launch.write(books||this.bookList(),collections||this.collections(),this.lastSync)
      this.cacheError=''
    }catch{this.cacheError='無法儲存快速啟動書目'}
  }
  row(key){return this.cache?.row(key)??this.records.get(key)}
  value(key){return this.row(key)?.[2]}
  book(id){
    const entry=this.value('book/'+id)
    if(!entry)return
    const {meta,gen}=entry
    const progress=this.row('progress/'+gen)
    const origin=!this.store.local?{nas:!!entry.nas,drive:!!(entry.source||entry.file),missing:!!entry.missing}:{}
    return {...meta,...origin,...this.value('profile/'+gen),edition:this.value('edition/'+gen),coverKey:entry.cover,profileRevision:token(this.row('profile/'+gen)),...this.value('category/'+gen),...progress?.[2],revision:token(progress)}
  }
  notes(gen){
    const keys=new Set([...this.records.keys(),...(this.cache?.pending.keys()||[])])
    return [...keys].filter(k=>k.startsWith('mark/'+gen+'/')).map(k=>this.row(k)).filter(v=>v?.[2])
      .map(v=>({...v[2],revision:token(v)})).sort((a,b)=>b.updated-a.updated)
  }
  scheduleUpload(delay=8000){
    if(!this.cache||this.cache.stopped||this.store.offline||!navigator.onLine)return
    if(delay&&this.uploadTimer)return
    clearTimeout(this.uploadTimer)
    this.uploadTimer=setTimeout(async()=>{
      this.uploadTimer=null
      if(!this.cache?.pending.size||this.cache.stopped||this.uploading||!navigator.onLine)return
      this.uploading=true
      try{
        await this.request('/api/reconnect',{background:true})
      }catch(e){
        this.syncError=e.message
        this.cache?.paint()
      }finally{
        this.uploading=false
        if(this.cache?.pending.size&&(this.disconnected||this.syncError))this.scheduleUpload(30000)
        else if(this.moreWrites)this.scheduleUpload()
        this.moreWrites=false
      }
    },delay)
  }
  async saveReading(changes,id,local=false){
    if(local){
      const [[,row]]=await this.cache.queue(changes,this)
      if(this.uploading)this.moreWrites=true
      this.scheduleUpload(document.hidden?0:8000)
      return token(row)
    }
    if(!this.disconnected){
      try{
        await this.commit(changes)
        if(this.cache?.target.has(id))await this.cache.snapshot(this).catch(()=>toast('已同步，離線副本更新失敗'))
        return
      }catch(e){
        if(!e.network||!this.cache?.ready.has(id))throw e
        this.disconnected=true
      }
    }
    if(!this.cache?.ready.has(id))throw Error('本書尚未下載，請先連線')
    await this.cache.queue(changes,this)
  }
  async remoteFile(entry,id){
    // asset() already checked the local download. Prefer the original Drive
    // copy, then only a verified byte-for-byte match on the paired NAS.
    if(!entry.nas)return entry.source?this.original(entry.source,id):this.store.read(entry.file)
    if(entry.source||entry.file){
      try{
        const file=entry.source?await this.original(entry.source,id):await this.store.read(entry.file)
        if(entry.source||await digest(file)===id)return file
      }catch{ /* The registered second source is independent. */ }
    }
    try{
      const file=await this.store.nas('read',{hash:id,size:entry.meta.bytes})
      if(file.size!==entry.meta.bytes||await digest(file)!==id)throw failure(409,'NAS 原書已變更，請更新書架。舊版紀錄已保留。')
      return file
    }catch(e){
      if(e.status)throw e
      throw failure(503,'NAS 取書中斷，請檢查連線後重試')
    }
  }
  async asset(entry,id,kind){
    if(this.cache?.ready.has(id)){
      const blob=await this.cache.read(id,kind)
      if(blob)return blob
    }
    if(this.store.offline||this.cache&&!navigator.onLine)throw Error('此書尚未下載，請先連線')
    if(kind==='file')return this.remoteFile(entry,id)
    if(!entry.cover)throw Error('沒有封面')
    return this.store.local?this.store.read(entry.cover):this.store.cover(entry.cover)
  }
  request(url,opts={}){
    const match=url.match(/^\/api\/books\/([a-f0-9]{64})(?:\/(file|cover|category|progress|marks))?$/)
    if(match&&['file','cover'].includes(match[2])&&(!opts.method||opts.method==='GET')){
      const entry=this.value('book/'+match[1])
      if(entry)return this.asset(entry,match[1],match[2])
    }
    // The account's durable outbox is independent of Drive's write lock.
    // Keep note edits and reads ordered even while an upload is stalled.
    const reading=match&&['marks','progress'].includes(match[2])
    const time=url==='/api/activity'&&opts.method==='PUT'&&JSON.parse(opts.body).kind==='time'
    if(this.cache&&!this.cache.stopped&&document.body.classList.contains('reading')&&
      (time||reading&&this.book(match[1]))){
      const task=this.localWrites.then(()=>this.run(url,match,opts,true))
      this.localWrites=task.catch(()=>{})
      return task
    }
    const run=async()=>{await this.localWrites;return this.run(url,match,opts)}
    const locked=()=>navigator.locks?navigator.locks.request(lockName,run):run()
    const task=this.queue.then(locked)
    this.queue=task.catch(e=>{
      if(e.network||e.status===401||e.status>=500)this.syncError=e.message
    }).finally(()=>document.dispatchEvent(new Event('sync-state')))
    return task
  }
  async original(source,id){
    const blob=await this.store.scanRead(source)
    if(await digest(blob)!==id)throw failure(409,'原書已變更，請重新掃描以保留舊版筆記')
    return blob
  }
  async add(id,{headers={},body,cover,restore,source,metadata}){
    if(this.book(id))return {book:this.book(id),duplicate:true}
    if(this.value('removed/'+id)?.until>Date.now())return recover(this,id)
    const field=name=>decodeURIComponent(headers['X-'+name]||'').trim().slice(0,180)
    const m=restore?.book||{title:field('Title'),author:field('Author'),reason:field('Reason'),
      format:field('Format'),category:field('Category'),series:field('Series'),volume:Number(field('Volume'))}
    if(!body?.size||body.size>256*1024*1024||!['epub','pdf','mobi'].includes(m.format)||!m.title)
      throw Error('書檔或書名有誤')
    const gen=crypto.randomUUID()
    const meta={...extra(metadata||m),id,title:m.title,author:m.author||'',format:m.format,bytes:body.size,category:m.category||'待分類',
      reason:m.reason||'',series:m.series||'',volume:m.volume||0,created:m.created||Date.now(),touched:0,position:null,cover:0}
    if(source&&(this.store.local||!/^[-\w]{6,180}$/.test(source.id)||source.hash&&source.hash!==id))
      throw Error('來源書檔無效')
    const linked=source?{id:source.id,hash:source.hash||''}:undefined
    if(linked)meta.linked=true
    const file=linked?undefined:await this.store.write(body,id+'.'+meta.format)
    let pic
    try {
      if(cover?.size && cover.size<=150000){
        pic=await this.store.write(cover,id+'.jpg')
        meta.cover=1
      }
    }catch{
      toast('封面上傳失敗，已保留書檔')
    }
    const changes=[['book/'+id,{meta,gen,file,cover:pic,source:linked}]]
    if(m.position)changes.push(['progress/'+gen,{position:m.position,touched:m.touched||0}])
    for(const mark of restore?.marks||[]) changes.push(['mark/'+gen+'/'+mark.id,mark])
    await this.commit(changes)
    return {book:this.book(id),duplicate:false}
  }
  generation=id=>this.value('book/'+id)?.gen
  journal(books){
    const ids=new Map(books.map(b=>[this.generation(b.id),b.id]))
    const keys=new Set([...this.records.keys(),...(this.cache?.pending.keys()||[])])
    return journal(Array.from(keys,k=>[k,this.value(k)]),ids)
  }
  async catalog({items,onProgress}){
    if(this.store.local||this.store.offline)throw Error('請連結 Google Drive 匯入書目')
    // Verify the signed-in account can actually read this app's source.
    // A catalog only links by hash. The viewer always checks the source parent on read.
    await this.store.scanFiles()
    await this.store.directory()
    let added=0,skipped=0
    for(let i=0;i<items.length;i+=40){
      await this.sync()
      if(this.disconnected)throw Error('已中斷，連線後可以重新選取同一份書目')
      const changes=[],batch=items.slice(i,i+40)
      // Keep index commits serialized even while thumbnails are uploaded in parallel.
      const recovered=new Set()
      for(const {id} of batch)if(!this.book(id)&&this.value('removed/'+id)?.until>Date.now()){
        await recover(this,id)
        recovered.add(id)
        added++
      }
      for(let j=0;j<batch.length;j+=5){
        const rows=await Promise.all(batch.slice(j,j+5).map(async item=>{
          const {id,title,author,format,category,bytes}=item
          if(recovered.has(id))return
          if(this.book(id)){skipped++;return}
          const pic=await item.cover()
          const cover=pic?await this.store.write(pic,id+'.jpg'):undefined
          const meta={id,title,author,format,category,bytes,linked:true,reason:'手動指定',series:'',volume:0,
            created:Date.now(),touched:0,position:null,cover:cover?1:0}
          return ['book/'+id,{meta,gen:crypto.randomUUID(),cover,source:{id:item.source,hash:id}}]
        }))
        changes.push(...rows.filter(Boolean))
        onProgress(i+Math.min(batch.length,j+5))
      }
      if(changes.length){
        await this.sync()
        if(this.disconnected)throw Error('已中斷，連線後可以重新選取同一份書目')
        const fresh=changes.filter(([key])=>!this.value(key))
        if(fresh.length)await this.commit(fresh)
        skipped+=changes.length-fresh.length
        added+=fresh.length
      }
    }
    return {added,skipped}
  }
  collections(){
    const rows=[]
    for(const [key,row] of this.records)if(key.startsWith('list/')||key.startsWith('member/'))rows.push([key,row[2]])
    return collections(rows,this.generation)
  }
  async run(url,match,opts,local=false){
    const method=opts.method||'GET'
    // The login listing is only for the first shelf render, never a write.
    const initialFiles=this.initialFiles
    this.initialFiles=undefined
    if(url==='/api/reconnect')return this.sync(undefined,opts.background)
    if(url==='/api/link-sources'&&method==='PUT'){
      if(this.store.local||this.store.offline)throw Error('請先連結 Google Drive')
      await this.sync()
      if(this.disconnected||this.cache?.pending.size)throw Error('請先完成同步再連接來源')
      const {linkBatch}=await import('./sources.js')
      return linkBatch(this,opts)
    }
    if(url==='/api/loans'&&method==='PUT'){
      if(this.store.local||this.store.offline||!navigator.onLine)throw Error('請連線並使用原 Google 帳號')
      const {op,id,days,expires,pin,label,offset}=JSON.parse(opts.body)
      if(op==='revoke')return this.store.loan(op,{id})
      await this.sync()
      if(this.disconnected)throw Error('借閱管理需要網路連線')
      if(op==='list'){
        const result=await this.store.loan(op,{offset})
        for(const row of result.items)row.label=this.value('loan-note/'+row.id)||''
        return result
      }
      const b=this.book(id)
      if(op!=='create'||!b||!b.drive)throw Error('請重新選取一本書')
      const result=await this.store.loan(op,{hash:b.id,format:b.format,title:b.title,days,expires,pin})
      if(label){
        try{
          await this.commit([['loan-note/'+result.item.id,String(label).trim().slice(0,48)]])
          result.item.label=label
        }catch{result.warning='借閱已建立，但私人備註未同步。'}
      }
      return result
    }
    if(url==='/api/metadata-patch'&&method==='PUT'){
      await this.sync()
      const {applyPatch}=await import('./metadata-patch.js')
      return applyPatch(this,opts)
    }
    if(url==='/api/organizer'&&method==='PUT'){
      await this.sync()
      return organizeShelf(this,opts)
    }
    if(url==='/api/vault'){
      await this.sync()
      return vault(this,JSON.parse(opts.body))
    }
    if(url==='/api/preview')return this.remember()
    if(url==='/api/catalog'&&method==='PUT')return this.catalog(opts)
    if(url==='/api/activity'&&method==='PUT'){
      const item=JSON.parse(opts.body)
      if(!local)await this.sync()
      const change=activityChange(item,this.generation(item.book))
      if(item.kind==='time')await this.saveReading([change],item.book,local)
      else{
        if(this.disconnected)throw Error('請連線後再調整年度目標或讀完狀態')
        await this.commit([change])
        if(this.cache)await this.cache.snapshot(this).catch(()=>toast('離線紀錄更新失敗'))
      }
      return {ok:true}
    }
    if(this.cache&&method!=='GET'&&!['marks','progress'].includes(match?.[2])&&
        (this.store.offline||!navigator.onLine))throw Error('請連線後再調整書架')
    if(url.startsWith('/api/books?')){
      await this.sync(initialFiles)
      if(this.cache&&!this.disconnected){
        this.snapshotError=''
        await this.cache.snapshot(this,true).catch(()=>{
          this.snapshotError='離線書架無法更新，請檢查儲存空間'
          toast(this.snapshotError)
        })
      }
      const books=this.bookList()
      if(this.disconnected){
        const saved=books.filter(b=>this.cache.ready.has(b.id))
        return {next:null,offline:true,collections:[{id:'shelf',name:'我的書架',books:saved.map(b=>b.id)}],books:saved,journal:this.journal(saved)}
      }
      const collections=this.collections()
      await this.remember(books,collections)
      return {next:null,collections,books,journal:this.journal(books)}
    }
    if(url==='/api/reclassify'&&method==='PUT'){
      await this.sync()
      if(this.disconnected)throw Error('請連線後再調整分類')
      const updates=reviewChanges(JSON.parse(opts.body),id=>this.book(id))
      if(updates.length)await checkpoint(this,'category')
      await this.commit(updates.map(({id,...data})=>['category/'+this.generation(id),data]))
      await this.remember()
      return updates
    }
    if(url==='/api/collections'&&method==='PUT'){
      await this.sync()
      if(this.disconnected)throw Error('請連線後再調整書架')
      const changes=editCollections(this.collections(),JSON.parse(opts.body),this.generation)
      if(changes.length)await this.commit(changes)
      if(this.cache)await this.cache.snapshot(this,true).catch(()=>toast('書架已同步，離線副本未完成'))
      const result=this.collections()
      await this.remember(null,result)
      return result
    }
    if(!match)throw Error('不支援的書庫動作')
    const [,id,action]=match
    if(!local)await this.sync()
    if(this.disconnected&&!['marks','progress'].includes(action)&&method!=='GET')throw Error('請連線後再管理書籍')
    if(!action&&method==='PUT')return this.add(id,opts)
    const book=this.book(id)
    if(!book)throw failure(404,'書籍已移除，請更新書架')
    const {gen,file,cover,source}=this.value('book/'+id)
    if(method==='GET'){
      if(!action)return opts.withMarks?{book,marks:this.notes(gen)}:book
      if(action==='marks')return this.notes(gen)
      if(action==='file'&&source)return this.original(source,id)
      if(action==='file'||action==='cover')return this.store.read(action==='file'?file:cover)
    }
    if(!action&&method==='DELETE'){
      await recycle(this,id)
      return {ok:true}
    }
    const item=JSON.parse(opts.body)
    if(this.cache)item.revision=this.cache.revision(item.revision)
    if(action==='category'){
      const {category,series,volume}=item
      if(item.from!==undefined&&(item.from!==book.category||item.oldReason!==book.reason||
         JSON.stringify(item.oldTopics)!==JSON.stringify(book.topics||[])||item.oldSeries!==(book.series||'')||item.oldVolume!==(book.volume||0)))
        throw failure(409,'分類或套書已更新，請先重新整理')
      const topics=bookTopics(item.topics??book.topics)
      if(!categories.includes(category)||typeof series!=='string'||series.length>180||!Number.isSafeInteger(volume)||volume<0||volume>99999)
        throw Error('分類或集數有誤')
      await this.commit([['category/'+gen,{category,topics,series:series.trim(),volume:series.trim()?volume:0,reason:category===book.category&&!item.lock?book.reason:'手動指定'}]])
      await this.remember()
      return this.book(id)
    }
    if(action==='progress'){
      if(book.revision!==item.revision)throw failure(409,'其他裝置已更新進度',{book})
      const value=progressRecord(book,item)
      const revision=await this.saveReading([['progress/'+gen,value]],id,local)
      return {...value,revision:revision??token(this.row('progress/'+gen))}
    }
    if(action==='marks'){
      const key='mark/'+gen+'/'+item.id
      if(token(this.row(key))!==item.revision)throw failure(409,'筆記已變更，請重新開啟清單')
      if(method==='DELETE'){await this.saveReading([[key,null]],id,local);return {ok:true}}
      if(!/^[a-f0-9-]{36}$/.test(item.id)||!(item.note+item.quote).trim()||item.note.length>5000||item.quote.length>5000)
        throw Error('請輸入重點或筆記，每項最多 5000 字')
      const saved={id:item.id,anchor:item.anchor,quote:item.quote,note:item.note,updated:Date.now()}
      const revision=await this.saveReading([[key,saved]],id,local)
      return {...saved,revision:revision??token(this.row(key))}
    }
    throw Error('此書庫不支援該操作')
  }
}

export async function dispatch(url,opts={}){
  if(!shelf)throw failure(401,'請選擇書庫')
  const store=shelf.store
  if(url==='/api/offline-plan'){
    if(!shelf.cache||store.offline||!navigator.onLine)throw Error('請連線後再設定離線下載')
    const current=shelf
    const apply=async()=>{
      if(!current.cache||current!==shelf)return
      await current.sync()
      if(current.disconnected)throw Error('請先重新連線')
      await current.cache.configure(current,opts.budget,opts.pins)
    }
    const task=current.queue.then(()=>navigator.locks?navigator.locks.request(lockName,apply):apply())
    current.queue=task.catch(()=>{})
    return task
  }
  if(url==='/api/downloaded'){
    const id=opts.id,entry=shelf.value('book/'+id)
    if(!entry)return
    return store.local?shelf.store.read(entry.file):shelf.cache?.ready.has(id)?shelf.cache.read(id,'file'):undefined
  }
  if(!store.local&&!store.offline&&url==='/api/nas')return store.nas(opts.op,opts.params)
  if(!store.local&&!store.offline&&url==='/api/quota')return store.quota()
  if(!store.local&&url==='/api/source')return opts.source?store.scanRead(opts.source):store.scanFiles()
  if(url==='/api/session'){
    if(opts.method==='DELETE'){
      await shelf.localWrites
      await shelf.queue
      if(shelf.cache?.pending.size&&!store.offline)throw Error('請先完成待同步的閱讀紀錄，再登出')
      if(!store.local&&!store.offline&&remembered())await forget()
      if(shelf.cache&&!store.offline)await shelf.cache.clear()
      if(!store.offline)await shelf.launch?.clear()
      ;(await import('./passages.js')).clearText()
      clearTimeout(shelf.uploadTimer)
      sessionStorage.removeItem(prefix+'local')
      shelf=null
      return {ok:true}
    }
    return store.local?{local:true,mode:localLabel,location:'此裝置 · 資料只保存在本瀏覽器'}:
      {mode:'Google Drive',location:'Google Drive · '+store.label,offline:!!store.offline}
  }
  return shelf.request(url,opts)
}
function renewDialog(connect){
  return new Promise((resolve,reject)=>{
    const d=el('dialog')
    const retry=button('重新連結',async()=>{
      retry.disabled=true
      try{await connect();resolve();d.close()}
      catch(e){retry.disabled=false;d.querySelector('p').textContent=e.message}
    },'primary')
    d.append(el('h2','連線逾時'),el('p','請重新授權原本的 Google 帳號，繼續儲存。'),retry,button('取消',()=>d.close()))
    document.body.append(d)
    d.addEventListener('close',()=>{d.remove();reject(Error('尚未重新授權，請重試儲存'))},{once:true})
    d.showModal()
  })
}
export async function setup(refresh){
  const configured=document.querySelector('meta[name="leaf-client"]').content
  const setting=prefix+'google-client'
  const id=configured||localStorage.getItem(setting)||''
  const display=message=>{$('signinError').textContent=message}
  $('origin').textContent=location.origin
  $('client').value=id
  $('syncAction').onclick=()=>syncCenter(shelf,refresh)
  const offlineLogin=$('offlineLogin')
  offlineLogin.hidden=!lastAccount()
  const offline=async()=>{
    const account=lastAccount()
    if(!account)return
    try{
      const cached=new Shelf({offline:true,label:'離線書架'})
      cached.cache=await new Offline().open(account)
      await cached.cache.restore(cached)
      shelf=cached
      document.body.classList.remove('deviceLibrary')
      $('offlineAction').textContent='重新連結'
      $('offlineAction').onclick=()=>location.reload()
      await refresh()
    }catch(e){display(e.message)}
  }
  offlineLogin.onclick=offline
  const reconnect=()=>{
    if(!shelf?.cache)return
    shelf.cache.paint()
    if(shelf.store.offline){
      if(navigator.onLine)toast('請從離線書架重新連結原 Google 帳號')
      return
    }
    if(navigator.onLine&&shelf.cache.pending.size)
      shelf.request('/api/reconnect').catch(()=>toast('紀錄保留在本機，請稍後重新連結'))
  }
  window.addEventListener('online',()=>{reconnect();shelf?.cache?.retry()})
  window.addEventListener('offline',()=>{shelf?.cache?.paint();refresh()})
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden)shelf?.scheduleUpload(0)
    else reconnect()
  })
  window.addEventListener('pagehide',()=>shelf?.scheduleUpload(0))
  $('setup').hidden=!!configured
  $('apply').onclick=()=>{
    const next=$('client').value.trim()
    if(!validID(next))return display('請輸入正確的 Google 網頁用戶端 ID')
    localStorage.setItem(setting,next)
    location.reload()
  }
  const start=async store=>{
    $('drive').disabled=$('device').disabled=offlineLogin.disabled=remember.disabled=$('forgetDevice').disabled=true
    display('')
    try{
      if(store.local){await store.open();sessionStorage.setItem(prefix+'local','yes')}
      let startup
      const files=store.local?undefined:(await store.login(false,true)).listing
      shelf=new Shelf(store,files)
      if(!store.local){
        const account=await accountKey(store)
        try{
          shelf.launch=await launchCache(account)
          startup=await shelf.launch.read()
          shelf.lastSync=startup?.at||0
        }catch{shelf.cacheError='此瀏覽器無法使用快速啟動書目'}
        const on=async()=>{
          const cache=await new Offline().open(account)
          cache.shelf=shelf
          shelf.cache=cache
          preference(account,true)
        }
        const off=async()=>{
          await shelf.localWrites
          await shelf.queue
          await shelf.cache.clear()
          shelf.cache=null
          preference(account,false)
          $('offlineStatus').textContent='尚未開啟離線閱讀'
        }
        $('offlineAction').onclick=()=>settings(shelf,on,off,refresh)
        if(isEnabled(account))try{await on()}catch{toast('此裝置無法使用離線儲存')}
      }
      document.body.classList.toggle('deviceLibrary',!!store.local)
      await refresh(startup)
    }catch(e){display(e.message)}
    finally{
      $('drive').disabled=validID(id)&&!window.google?.accounts?.oauth2
      $('device').disabled=offlineLogin.disabled=remember.disabled=$('forgetDevice').disabled=false
      $('forgetDevice').hidden=!remembered()
    }
  }
  const device=async()=>start(new Device())
  const remember=$('rememberDevice')
  remember.checked=remembered()
  $('forgetDevice').hidden=!remembered()
  $('forgetDevice').onclick=async()=>{
    try{await forget();location.reload()}catch(e){display(e.message)}
  }
  $('device').onclick=device
  if(validID(id)){
    $('drive').disabled=true
    loadGoogle().then(()=>{$('drive').disabled=remember.disabled}).catch(e=>display(e.message))
    $('drive').onclick=()=>start(new Drive(id,renewDialog,remember.checked?'remember':'once'))
  }else{
    $('drive').textContent='設定 Google Drive'
    $('drive').onclick=()=>{$('setup').open=true;$('client').focus()}
    $('googleHint').textContent='管理者完成 Google 登入設定後，即可跨裝置同步。'
  }
  if(!navigator.onLine&&lastAccount())await offline()
  else if(validID(id)&&remembered()&&sessionStorage.getItem(prefix+'local')!=='yes'){
    $('login').hidden=false
    display('正在重新連結私人書庫…')
    await start(new Drive(id,renewDialog,'auto'))
    $('forgetDevice').hidden=!remembered()
  }
  else if(sessionStorage.getItem(prefix+'local')==='yes'){
    const store=new Device()
    try{await store.open();shelf=new Shelf(store);document.body.classList.add('deviceLibrary')}
    catch{sessionStorage.removeItem(prefix+'local')}
  }
}
