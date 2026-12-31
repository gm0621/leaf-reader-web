import { $,toast,el,button } from './common.js'
import { Drive,loadGoogle,validID } from './drive.js'
import { categories,reviewChanges } from './classify.js'
import { digest } from './import.js'
import { collections,editCollections } from './collections.js'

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
  }
  async sync(initialFiles){
    const states=await this.store.states(initialFiles)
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
    const id=await this.store.save([...own],this.writer,this.index)
    this.own=own;this.index=id
    for(const [key] of changes)this.records.set(key,own.get(key))
  }
  value(key){return this.records.get(key)?.[2]}
  book(id){
    const entry=this.value('book/'+id)
    if(!entry)return
    const {meta,gen}=entry
    const progress=this.records.get('progress/'+gen)
    return {...meta,...this.value('category/'+gen),...progress?.[2],revision:token(progress)}
  }
  notes(gen){
    return [...this.records].filter(([k,v])=>k.startsWith('mark/'+gen+'/')&&v[2])
      .map(([,v])=>({...v[2],revision:token(v)})).sort((a,b)=>b.updated-a.updated)
  }
  request(url,opts={}){
    const match=url.match(/^\/api\/books\/([a-f0-9]{64})(?:\/(file|cover|category|progress|marks))?$/)
    if(match&&['file','cover'].includes(match[2])&&(!opts.method||opts.method==='GET')){
      const entry=this.value('book/'+match[1])
      if(match[2]==='file'&&entry?.source)return this.original(entry.source,match[1])
      const file=entry?.[match[2]]
      if(file)return match[2]==='cover'&&!this.store.local?this.store.cover(file):this.store.read(file)
    }
    const run=()=>this.run(url,match,opts)
    const locked=()=>navigator.locks?navigator.locks.request(lockName,run):run()
    const task=this.queue.then(locked)
    this.queue=task.catch(()=>{})
    return task
  }
  async original(source,id){
    const blob=await this.store.scanRead(source)
    if(await digest(blob)!==id)throw failure(409,'原書已變更，請重新掃描以保留舊版筆記')
    return blob
  }
  async add(id,{headers={},body,cover,restore,source}){
    if(this.book(id))return {book:this.book(id),duplicate:true}
    const field=name=>decodeURIComponent(headers['X-'+name]||'').trim().slice(0,180)
    const m=restore?.book||{title:field('Title'),author:field('Author'),reason:field('Reason'),
      format:field('Format'),category:field('Category'),series:field('Series'),volume:Number(field('Volume'))}
    if(!body?.size||body.size>256*1024*1024||!['epub','pdf','mobi'].includes(m.format)||!m.title)
      throw Error('書檔或書名有誤')
    const gen=crypto.randomUUID()
    const meta={id,title:m.title,author:m.author||'',format:m.format,bytes:body.size,category:m.category||'待分類',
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
  collections(){
    const rows=[]
    for(const [key,row] of this.records)if(key.startsWith('list/')||key.startsWith('member/'))rows.push([key,row[2]])
    return collections(rows,this.generation)
  }
  async run(url,match,opts){
    const method=opts.method||'GET'
    // The login listing is only for the first shelf render, never a write.
    const initialFiles=this.initialFiles
    this.initialFiles=undefined
    if(url.startsWith('/api/books?')){
      await this.sync(initialFiles)
      return {next:null,collections:this.collections(),books:[...this.records.keys()].filter(k=>k.startsWith('book/')).map(k=>this.book(k.slice(5))).filter(Boolean)}
    }
    if(url==='/api/reclassify'&&method==='PUT'){
      await this.sync()
      const updates=reviewChanges(JSON.parse(opts.body),id=>this.book(id))
      await this.commit(updates.map(({id,...data})=>['category/'+this.generation(id),data]))
      return updates
    }
    if(url==='/api/collections'&&method==='PUT'){
      await this.sync()
      const changes=editCollections(this.collections(),JSON.parse(opts.body),this.generation)
      if(changes.length)await this.commit(changes)
      return this.collections()
    }
    if(!match)throw Error('不支援的書庫動作')
    const [,id,action]=match
    await this.sync()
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
      await this.commit([['book/'+id,null],...Array.from(this.records.keys()).filter(k=>
        k==='progress/'+gen || k==='category/'+gen || k.startsWith('mark/'+gen+'/') || k.startsWith('member/')&&k.endsWith('/'+id)).map(k=>[k,null])])
      try{for(const f of [source?null:file,cover].filter(Boolean))await this.store.trash(f)}
      catch{toast('書架已移除，請檢查 Drive 中是否仍有檔案')}
      return {ok:true}
    }
    const item=JSON.parse(opts.body)
    if(action==='category'){
      const {category,series,volume}=item
      if(!categories.includes(category)||typeof series!=='string'||series.length>180||!Number.isSafeInteger(volume)||volume<0||volume>99999)
        throw Error('分類或集數有誤')
      await this.commit([['category/'+gen,{category,series:series.trim(),volume:series.trim()?volume:0,reason:category===book.category?book.reason:'手動指定'}]])
      return this.book(id)
    }
    if(action==='progress'){
      if(book.revision!==item.revision)throw failure(409,'其他裝置已更新進度',{book})
      await this.commit([['progress/'+gen,{position:item.position,touched:Date.now()}]])
      const {revision,touched}=this.book(id)
      return {revision,touched}
    }
    if(action==='marks'){
      const key='mark/'+gen+'/'+item.id
      if(token(this.records.get(key))!==item.revision)throw failure(409,'筆記已變更，請重新開啟清單')
      if(method==='DELETE'){await this.commit([[key,null]]);return {ok:true}}
      if(!/^[a-f0-9-]{36}$/.test(item.id)||!(item.note+item.quote).trim()||item.note.length>5000||item.quote.length>5000)
        throw Error('請輸入重點或筆記，每項最多 5000 字')
      const saved={id:item.id,anchor:item.anchor,quote:item.quote,note:item.note,updated:Date.now()}
      await this.commit([[key,saved]])
      return {...saved,revision:token(this.records.get(key))}
    }
    throw Error('此書庫不支援該操作')
  }
}

export async function dispatch(url,opts={}){
  if(!shelf)throw failure(401,'請選擇書庫')
  const store=shelf.store
  if(!store.local&&url==='/api/source')return opts.source?store.scanRead(opts.source):store.scanFiles()
  if(url==='/api/session'){
    if(opts.method==='DELETE'){
      await shelf.queue
      sessionStorage.removeItem(prefix+'local')
      shelf=null
      return {ok:true}
    }
    return store.local?{local:true,mode:localLabel,location:'此裝置 · 資料只保存在本瀏覽器'}:
      {mode:'Google Drive',location:'Google Drive · '+store.label}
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
  $('setup').hidden=!!configured
  $('apply').onclick=()=>{
    const next=$('client').value.trim()
    if(!validID(next))return display('請輸入正確的 Google 網頁用戶端 ID')
    localStorage.setItem(setting,next)
    location.reload()
  }
  const start=async store=>{
    $('drive').disabled=$('device').disabled=true
    display('')
    try{
      if(store.local){await store.open();sessionStorage.setItem(prefix+'local','yes')}
      const files=store.local?undefined:await store.login()
      shelf=new Shelf(store,files)
      document.body.classList.toggle('deviceLibrary',!!store.local)
      await refresh()
    }catch(e){display(e.message)}
    finally{$('drive').disabled=$('device').disabled=false}
  }
  const device=async()=>start(new Device())
  $('device').onclick=device
  if(validID(id)){
    $('drive').disabled=true
    loadGoogle().then(()=>{$('drive').disabled=false}).catch(e=>display(e.message))
    $('drive').onclick=()=>start(new Drive(id,renewDialog))
  }else{
    $('drive').textContent='設定 Google Drive'
    $('drive').onclick=()=>{$('setup').open=true;$('client').focus()}
    $('googleHint').textContent='管理者完成 Google 登入設定後，即可跨裝置同步。'
  }
  if(sessionStorage.getItem(prefix+'local')==='yes'){
    const store=new Device()
    try{await store.open();shelf=new Shelf(store);document.body.classList.add('deviceLibrary')}
    catch{sessionStorage.removeItem(prefix+'local')}
  }
}
