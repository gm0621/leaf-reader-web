import { $,button,el,toast } from './common.js'
import { mergeTrail } from './journal.js'
import { digest } from './import.js'

const scope='gimmy-offline-v1:'+new URL('.',location.href).pathname
const last=scope+'last'
const token=row=>row?row[0]+':'+row[1]:0
const message=()=>new Error('離線空間不足或無法寫入，請檢查裝置儲存空間')
const isReading=k=>k.startsWith('progress/')||k.startsWith('mark/')
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
const mobile=()=>navigator.maxTouchPoints>0||matchMedia('(pointer: coarse)').matches
export function lastAccount(){return localStorage.getItem(last)}
export async function accountKey(store){
  return digest(new Blob([store.clientId+'|'+store.user.permissionId]))
}
export function isEnabled(id){return (localStorage.getItem(scope+id)??(mobile()?'on':'off'))==='on'}
function connect(id){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(scope+id,1)
    req.onupgradeneeded=()=>req.result.createObjectStore('data')
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(message())
  })
}
function resolveProgress(local,remote){
  const pct=x=>Math.round((x?.position?.fraction||0)*100)+'%'
  return new Promise(resolve=>{
    const d=el('dialog')
    const choose=(label,value)=>button(label,()=>{d.close();resolve(value)})
    d.append(el('h2','同一本書有兩個閱讀位置'),el('p','選擇續讀位置，另一個位置會保留在閱讀歷程。'),
      choose('保留本機 '+pct(local),true),choose('保留雲端 '+pct(remote),false))
    d.oncancel=e=>e.preventDefault()
    d.onclose=()=>d.remove()
    document.body.append(d);d.showModal()
  })
}

// Only this account's shelf and local outbox. No Google credentials are stored.
export class Offline {
  ready=new Set()
  pending=new Map()
  failed=new Set()
  priority=new Set()
  problems=new Map()
  target=new Map()
  aliases=new Map()
  pins=new Set()
  budget=0
  available=new Map()
  async configure(shelf,budget,pins){
    if(![0,2,5,10].includes(budget))throw Error('不支援的容量')
    await this.reload()
    await this.op('put','policy',{budget,pins})
    this.budget=budget
    this.pins=pins
    await this.snapshot(shelf,true)
  }
  async verify(){
    const bad=[]
    for(const [id,entry] of this.target){
      const file=this.ready.has(id)&&await this.read(id,'file')
      if(!file||file.size!==entry.meta.bytes||await digest(file)!==id){
        bad.push(entry.meta.title)
        this.ready.delete(id)
        this.failed.add(id)
        this.problems.set(id,'尚未下載或驗證失敗')
      }
    }
    this.paint()
    return bad
  }
  async open(id){
    this.id=id
    this.db=await connect(id)
    const policy=await this.op('get','policy')
    this.budget=policy?.budget||0
    this.pins=policy?.pins||new Set()
    const keys=await this.op('getAllKeys')
    this.ready=new Set(keys.filter(k=>k.startsWith('file/')).map(k=>k.slice(5)))
    await this.reload()
    return this
  }
  op(method,key,value){
    return new Promise((resolve,reject)=>{
      const tx=this.db.transaction('data',method.startsWith('get')?'readonly':'readwrite')
      const s=tx.objectStore('data')
      const req=method==='put'?s.put(value,key):s[method](key)
      tx.oncomplete=()=>resolve(req.result)
      tx.onabort=()=>reject(message())
    })
  }
  async reload(){this.pending=await this.op('get','outbox')||new Map()}
  async restore(shelf){
    shelf.lastSync=await this.op('get','lastSync')||0
    shelf.records=await this.op('get','snapshot')||new Map()
    this.shelf=shelf
    this.target=this.selection(shelf)
    if(!this.ready.size&&!this.pending.size)throw Error('尚未完成下載，請連線後開啟書架')
    this.paint()
  }
  selection(shelf){
    const selected=new Map()
    for(const id of shelf.collections()[0].books){
      const entry=shelf.value('book/'+id)
      if(entry)selected.set(id,entry)
    }
    this.available=selected
    const protectedGens=new Set([...this.pending.keys()].map(k=>k.split('/')[1]))
    // Keep a file until all its pending work has been acknowledged.
    for(const [id,entry] of this.target)if(protectedGens.has(entry.gen)&&this.ready.has(id)&&!selected.has(id))selected.set(id,entry)
    const rows=[...selected].map(([id,entry])=>{
      const p=shelf.value('progress/'+entry.gen)
      return {id,entry,held:this.pins.has(id)||protectedGens.has(entry.gen),
        active:!!p?.position&&!shelf.value('finish/'+entry.gen),at:p?.touched||entry.meta.created||0}
    })
    rows.sort((a,b)=>b.held-a.held||b.active-a.active||b.at-a.at)
    const plan=new Map()
    let left=this.budget?this.budget*1024**3:Infinity
    for(const {id,entry,held} of rows){
      const bytes=entry.meta.bytes||0
      if(!held&&bytes>left)continue
      plan.set(id,entry)
      left-=bytes
    }
    return plan
  }
  async snapshot(shelf,download=false){
    if(this.stopped)return
    this.shelf=shelf
    const selected=this.selection(shelf)
    const previous=this.target
    this.target=selected
    // A cover replacement should never redownload the whole book. Old
    // snapshots already have the cover ID, including those from 1.2.
    if(!previous.size&&this.ready.size){
      const old=await this.op('get','snapshot')
      for(const id of this.ready)previous.set(id,old?.get('book/'+id)?.[2])
    }
    for(const [id,entry] of selected)if(this.ready.has(id)&&entry.cover!==previous.get(id)?.cover){
      await this.op('delete','cover/'+id)
      if(entry.cover)try{
        await this.op('put','cover/'+id,await (await shelf.store.cover(entry.cover)).arrayBuffer())
      }catch{/* The original book remains readable. */}
    }
    for(const id of this.failed)if(!selected.has(id)){
      this.failed.delete(id)
      this.problems.delete(id)
    }
    for(const id of this.priority)if(!selected.has(id))this.priority.delete(id)
    const saved=new Map(),gens=new Set([...selected.values()].map(b=>b.gen))
    for(const [key,row] of shelf.records){
      const [kind,id,book]=key.split('/')
      if(kind==='notebook'||kind==='plan'||kind==='smart'||kind==='goal'||(kind==='book'&&selected.has(id))||(kind==='member'&&id==='shelf'&&selected.has(book))||
         ((kind==='edition'||kind==='profile'||kind==='category'||kind==='time'||kind==='review'||kind==='essay'||kind==='finish'||isReading(key))&&gens.has(id)))saved.set(key,row)
    }
    await this.op('put','snapshot',saved)
    if(shelf.lastSync)await this.op('put','lastSync',shelf.lastSync)
    localStorage.setItem(last,this.id)
    for(const id of this.ready)if(!selected.has(id)){
      if(this.pending.size&&!previous.get(id))continue
      this.ready.delete(id)
      await this.op('delete','file/'+id)
      await this.op('delete','cover/'+id)
    }
    if(download||[...selected.keys()].some(id=>!previous.has(id)))this.retry(null,false)
    this.paint()
  }
  retry(only=null,reset=true){
    if(this.stopped||this.shelf.store.offline||!navigator.onLine)return
    if(only){
      if(!this.target.has(only)||this.current===only)return
      this.priority.add(only)
      this.failed.delete(only)
      this.problems.delete(only)
    }else if(reset){
      for(const id of this.failed)this.priority.add(id)
      this.failed.clear()
      this.problems.clear()
    }
    if(this.running){this.paint();return}
    this.running=true
    this.download().catch(()=>toast(message().message)).finally(()=>{
      this.running=false
      this.current=null
      this.paint()
    })
  }
  async download(){
    while(!this.stopped&&navigator.onLine){
      const id=this.priority.values().next().value||[...this.target.keys()].find(id=>!this.ready.has(id)&&!this.failed.has(id))
      if(!id)return
      this.priority.delete(id)
      this.current=id
      const entry=this.target.get(id)
      if(!entry)continue
      this.paint()
      try{
        if(entry.meta.format==='pdf'&&'serviceWorker' in navigator){
          const reg=await navigator.serviceWorker.getRegistration()
          if(reg?.active)await preparePDF(reg.active)
        }
        const blob=await this.shelf.remoteFile(entry,id)
        if(this.stopped||this.target.get(id)?.gen!==entry.gen)continue
        if(blob.size!==entry.meta.bytes||!entry.source&&await digest(blob)!==id)throw Error('書檔檢查失敗')
        let cover
        if(entry.cover)try{cover=await (await this.shelf.store.cover(entry.cover)).arrayBuffer()}catch{}
        const data={bytes:await blob.arrayBuffer()}
        if(this.stopped||this.target.get(id)?.gen!==entry.gen)continue
        if(cover)await this.op('put','cover/'+id,cover)
        await this.op('put','file/'+id,data)
        if(!this.stopped&&this.target.has(id))this.ready.add(id)
        else if(!this.stopped){
          await this.op('delete','file/'+id)
          await this.op('delete','cover/'+id)
        }
      }catch(e){
        if(this.stopped||this.target.get(id)?.gen!==entry.gen)continue
        this.failed.add(id)
        this.problems.set(id,e.message||'請檢查網路與可用空間')
        if(e.message===message().message||e.network)break
      }
      this.paint()
    }
  }
  async read(id,kind){
    if(kind==='cover'){
      const bytes=await this.op('get','cover/'+id)
      return bytes?new Blob([bytes],{type:'image/jpeg'}):null
    }
    const data=await this.op('get','file/'+id)
    if(!data){this.ready.delete(id);return}
    return new Blob([data.bytes])
  }
  row(key){return this.pending.get(key)?.row}
  revision(value){return this.aliases.get(value)??value}
  // Use a single IndexedDB transaction across tabs. Never keep it open for
  // a network request. A local edit can arrive while Drive saves an older batch.
  updatePending(change){
    return new Promise((resolve,reject)=>{
      const tx=this.db.transaction('data','readwrite')
      const store=tx.objectStore('data'),read=store.get('outbox')
      let next,error
      read.onsuccess=()=>{
        try{
          next=read.result||new Map()
          change(next)
          store.put(next,'outbox')
        }catch(e){error=e;tx.abort()}
      }
      tx.onabort=()=>reject(error||message())
      tx.oncomplete=()=>{this.pending=next;resolve()}
    })
  }
  async queue(changes,shelf){
    const expected=new Map(changes.map(([key])=>[key,token(shelf.row(key))]))
    const rows=changes.map(([key,value])=>[key,[Date.now(),crypto.randomUUID(),value]])
    await this.updatePending(next=>{
      for(const [key,row] of rows){
        const old=next.get(key)
        const remote=shelf.records.get(key)
        if(!key.startsWith('time/')&&token(old?.row??remote)!==this.revision(expected.get(key)))
          throw Error('另一個分頁已更新這筆紀錄，請重新同步')
        // Keep even a deletion of a new note until any in-flight create
        // has been acknowledged. Otherwise it could come back on reload.
        next.set(key,{base:old?.base??token(remote),row})
      }
    })
    this.paint(true)
    return rows
  }
  async flush(shelf,quiet=false){
    if(!this.pending.size)return
    const changes=[],resolved=[],gens=new Set()
    for(const [key,row] of shelf.records)if(key.startsWith('book/')&&row[2])gens.add(row[2].gen)
    let split=false
    for(const [key,{base,row}] of this.pending){
      if(!gens.has(key.split('/')[1]))continue
      const remote=shelf.records.get(key),value=row[2]
      let dest=key
      if(!same(value,remote?.[2])&&!(value===null&&!remote)){
        if(key.startsWith('time/')){
          // The same session may already have acknowledged a later checkpoint.
          if(remote?.[2]?.ms>=value.ms){resolved.push([row,key,false]);continue}
        }else if(token(remote)!==base){
          if(key.startsWith('progress/')){
            const other=remote?.[2]
            if(other?.position){
              const keep=await resolveProgress(value,other)
              const chosen=keep?value:other
              changes.push([key,{...chosen,trail:mergeTrail(chosen,keep?other:value)}])
              resolved.push([row,key,keep])
              continue
            }
          }else{
            // Concurrent edits to one note are kept as two notes. Never
            // silently delete a remote edit or reassign it to another book.
            split=true
            if(!value){resolved.push([row,key,false]);continue}
            dest=key.slice(0,key.lastIndexOf('/')+1)+row[1]
          }
        }
        // The split note's embedded ID must match its new key. Reuse the
        // queued UUID so a retry can't create another copy of the same edit.
        if(dest===key)changes.push([key,value])
        else if(!shelf.records.has(dest))changes.push([dest,{...value,id:row[1]}])
      }
      resolved.push([row,key,dest===key])
    }
    if(changes.length)await shelf.commit(changes)
    await this.snapshot(shelf)
    await this.updatePending(left=>{
      for(const [row,key,alias] of resolved){
        const current=left.get(key)
        if(!current)continue
        const acknowledged=token(shelf.records.get(key))
        if(token(current.row)===token(row))left.delete(key)
        else if(alias)current.base=acknowledged
      }
    })
    for(const [row,key,alias] of resolved)
      if(alias)this.aliases.set(token(row),token(shelf.records.get(key)))
    if(split)toast('其他裝置也改過筆記，已保留雲端內容與本機新增的版本')
    else if([...this.pending.keys()].some(key=>!gens.has(key.split('/')[1])))toast('原書已移除，仍保留本機待同步紀錄')
    else if(!quiet&&!this.pending.size)toast('離線紀錄已同步到 Google Drive')
    this.paint()
  }
  paint(pendingOnly=false){
    if(this.stopped)return
    const bar=$('offlineBar')
    if(!bar)return
    bar.hidden=false
    bar.classList.remove('idle')
    if(!pendingOnly)document.dispatchEvent(new CustomEvent('offline-books',{detail:this.ready}))
    const pending=this.pending.size
    const online=!this.shelf?.store.offline&&navigator.onLine&&!this.shelf?.disconnected
    $('offlineStatus').textContent=(online?'':'離線中 · ')+
      (this.running?'下載中 ':'可離線閱讀 ')+this.ready.size+' / '+this.target.size+' 本'+
      (this.failed.size?' · '+this.failed.size+' 本未完成':'')+
      (pending?' · '+pending+' 筆待同步':'')
    document.body.classList.toggle('pendingDrive',!!pending)
    document.body.classList.toggle('disconnected',!online)
    if(!$('reader').hidden&&['已同步','已存本機，待同步','離線閱讀'].includes($('saved').textContent))
      $('saved').textContent=pending?'已存本機，待同步':online?'已同步':'離線閱讀'
    if(!pendingOnly)for(const b of document.querySelectorAll('[data-cached-book]'))b.hidden=!this.ready.has(b.dataset.cachedBook)
  }
  async clear(){
    await this.reload()
    if(this.pending.size)throw Error('仍有離線紀錄，請先連結原帳號完成同步')
    this.stopped=true
    await this.op('clear')
    this.db.close()
    this.ready.clear()
    this.priority.clear()
    this.failed.clear()
    this.problems.clear()
    document.dispatchEvent(new CustomEvent('offline-books',{detail:this.ready}))
    if(lastAccount()===this.id)localStorage.removeItem(last)
    document.body.classList.remove('pendingDrive','disconnected')
  }
}

// Private to a verified account. The preview never enters Shelf.records or the outbox.
export async function launchCache(account){
  const local=new Offline()
  local.db=await connect(account)
  const key='launch-v1'
  return {
    async read(){
      const saved=await local.op('get',key)
      if(saved?.account===account&&saved.books?.length&&saved.collections?.[0]?.id==='shelf')return saved
    },
    write(books,collections,at){
      const rows=books.map(({id,title,author,format,category,series,volume,created,touched,edition,nas,drive,missing,position})=>
        ({id,title,author,format,category,series,volume,created,touched,edition,nas,drive,missing,position:position?{fraction:position.fraction}:null}))
      return local.op('put',key,{account,at,books:rows,collections})
    },
    async clear(){
      await local.op('delete',key)
      local.db.close()
    }
  }
}
export function preference(id,enabled){localStorage.setItem(scope+id,enabled?'on':'off')}

let pdfReady
function preparePDF(worker){
  return pdfReady??=new Promise((resolve,reject)=>{
    const {port1,port2}=new MessageChannel()
    const finish=ok=>{
      clearTimeout(timeout)
      port1.close()
      if(ok)resolve()
      else{pdfReady=null;reject(Error('PDF 離線資源未完成，請連線後重試'))}
    }
    const timeout=setTimeout(()=>finish(false),180000)
    port1.onmessage=e=>finish(e.data)
    worker.postMessage({type:'pdf-offline'},[port2])
  })
}
