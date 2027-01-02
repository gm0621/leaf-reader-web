import { checkpoint } from './vault.js'
import { extra,isbn } from './library-model.js'
import { digest,readMetadata } from './import.js'
import { categories,classify } from './classify.js'

const need=(ok,message='書目已更新，請重新整理')=>{if(!ok)throw Error(message)}
const trim=(value,n=180)=>String(value??'').trim().slice(0,n)
async function inspect(s,books){
  const assets=s.store.local?await s.store.assetIds():new Set((await s.store.list('asset3')).map(f=>f.id))
  let sources=[],warning=''
  if(books.some(b=>b.linked&&b.drive!==false)){
    try{sources=await s.store.scanFiles()}
    catch{warning='唯讀來源暫時無法核對，未列為缺檔。'}
  }
  const ids=new Map(sources.map(f=>[f.id,f])),hashes=new Map(sources.filter(f=>f.hash).map(f=>[f.hash,f]))
  const missing=[],covers=[],relink=[]
  for(const {id} of books){
    const {cover,source,file,nas,missing:absent}=s.value('book/'+id)
    if(!cover||!assets.has(cover))covers.push(id)
    if(nas&&!absent)continue
    if(!source){if(!assets.has(file))missing.push(id);continue}
    if(warning)continue
    const current=ids.get(source.id)
    if(current&&(!current.hash||current.hash===id))continue
    if(hashes.has(id))relink.push(id)
    else missing.push(id)
  }
  return {missing,covers,relink,warning}
}
async function picture(s,id,entry,cover){
  need(cover?.size&&cover.size<=150000&&cover.type==='image/jpeg','無法使用這張封面，請換一張較小的圖片')
  const pic=await s.store.write(cover,id+'.jpg')
  return {...entry,cover:pic,meta:{...entry.meta,cover:1}}
}
async function repair(s,targets,opts,force){
  await checkpoint(s,'repair')
  const state=await inspect(s,targets)
  const sources=state.relink.length?await s.store.scanFiles():[]
  const changes=[],failed=[],updated=[],unchanged=[]
  for(const [i,b] of targets.entries()){
    const {id}=b
    if(opts.onProgress?.(i+1,targets.length)===false)break
    try{
      const original=s.value('book/'+id)
      let entry=original
      if(state.relink.includes(id)){
        const f=sources.find(f=>f.hash===id)
        need(f,'找不到相符來源')
        entry={...entry,source:{id:f.id,hash:id}}
      }
      const file=await s.remoteFile(entry,id)
      if(!entry.source)need(await digest(file)===id,'原書內容不符')
      const meta=await readMetadata(new File([file],'book.'+b.format))
      const fields={...extra(meta),author:trim(meta.author),series:trim(meta.series),volume:meta.volume||0}
      const patch={}
      for(const [k,v] of Object.entries(fields))if(v&&!b[k]&&(k!=='volume'||!b.series||fields.series===b.series))patch[k]=v
      if(Object.keys(patch).length)entry={...entry,meta:{...entry.meta,...patch}}
      if((force||state.covers.includes(id))&&meta.cover)entry=await picture(s,id,entry,meta.cover)
      const category=s.value('category/'+entry.gen)
      let review
      if(b.category==='待分類'&&b.reason!=='手動指定'){
        const found=classify({...meta,title:b.title})
        if(found.category!=='待分類')review={...category,category:found.category,reason:found.reason,series:b.series||patch.series||'',volume:b.volume||patch.volume||0}
      }
      if(category&&!b.series&&patch.series&&b.reason!=='手動指定'&&!review)
        review={...category,series:patch.series,volume:patch.volume||0}
      const profile=s.value('profile/'+entry.gen)
      if(profile){
        const fills=Object.entries(patch).filter(([k])=>Object.hasOwn(profile,k)&&!profile[k])
        if(fills.length)changes.push(['profile/'+entry.gen,{...profile,...Object.fromEntries(fills)}])
      }
      if(review)changes.push(['category/'+entry.gen,review])
      if(entry!==original)changes.push(['book/'+id,entry])
      if(review||entry!==original)updated.push(id)
      else unchanged.push(id)
    }catch(e){failed.push({id,error:e.message})}
  }
  if(changes.length)await s.commit(changes)
  return {updated,unchanged,failed}
}
function smartChange(s,item){
  const {id,name,category,format,rating,state}=item
  if(id)need(/^[\da-f-]{36}$/.test(id)&&s.value('smart/'+id),'書單已移除')
  if(item.op==='forget'){need(id);return ['smart/'+id,null]}
  need(trim(name,40),'請填寫書單名稱')
  need(!category||categories.includes(category),'分類不存在')
  need(['','epub','pdf','mobi'].includes(format)&&['','reading','unread','done'].includes(state)&&
    Number.isInteger(rating)&&rating>=0&&rating<=5,'篩選條件有誤')
  need(category||format||state||rating,'請至少選擇一個條件')
  return ['smart/'+(id||crypto.randomUUID()),{name:trim(name,40),category,format,rating,state}]
}
export async function organizeShelf(s,opts){
  need(!s.disconnected&&!s.cache?.pending.size,'請連線並先完成同步')
  const item=JSON.parse(opts.body),{op,id,ids=[id]}=item
  const books=s.bookList()
  if(op==='inspect')return inspect(s,books)
  let result={ok:true}
  const changes=[]
  if(['smart','forget'].includes(op))changes.push(smartChange(s,item))
  else{
    need(Array.isArray(ids)&&ids.length&&new Set(ids).size===ids.length,'請選取書籍')
    const targets=ids.map(x=>s.book(x))
    need(targets.every(Boolean))
    const b=targets[0],entry=s.value('book/'+b.id)
    const members=books.filter(x=>b.edition&&x.edition?.id===b.edition.id)
    if(op==='repair')result=await repair(s,targets,opts,item.force&&ids.length===1)
    else if(op==='group'){
      need(targets.length>=2,'請勾選至少兩個版本')
      const editions=new Set(targets.map(x=>x.edition?.id).filter(Boolean))
      const all=books.filter(x=>ids.includes(x.id)||editions.has(x.edition?.id))
      need(all.every(x=>ids.includes(x.id)),'請包含原有群組的所有版本')
      need(!item.preferred||ids.includes(item.preferred))
      await checkpoint(s,'merge')
      const value={id:crypto.randomUUID(),preferred:item.preferred||''}
      for(const x of all)changes.push(['edition/'+s.generation(x.id),value])
    }else if(op==='ungroup'||op==='prefer'){
      need(members.length)
      if(op==='prefer')need(!item.preferred||members.some(x=>x.id===item.preferred))
      for(const x of members)changes.push(['edition/'+s.generation(x.id),op==='ungroup'?null:{id:b.edition.id,preferred:item.preferred||''}])
    }else if(op==='profile'){
      need(item.revision===b.profileRevision,'其他裝置已更新書目，請重新整理後再編輯')
      const p=item.profile
      need(id===b.id&&trim(p.title),'請填寫書名')
      need(!p.isbn||isbn(p.isbn),'請檢查 ISBN 的位數或檢查碼')
      need(Number.isInteger(p.rating)&&p.rating>=0&&p.rating<=5,'請選擇星等')
      const profile={...extra(p),title:trim(p.title),author:trim(p.author),rating:p.rating,review:trim(p.review,5000)}
      changes.push(['profile/'+entry.gen,profile])
      if(opts.cover)changes.push(['book/'+id,await picture(s,id,entry,opts.cover)])
    }else if(op==='replace'){
      const file=opts.file
      need(id===b.id&&file?.size===b.bytes&&await digest(file)===id,'檔案內容不符，未變更原書及筆記')
      const fileId=await s.store.write(file,id+'.'+b.format)
      changes.push(['book/'+id,{...entry,file:fileId,source:null,meta:{...entry.meta,linked:false}}])
    }else throw Error('不支援此操作')
  }
  if(changes.length)await s.commit(changes)
  await s.remember()
  return result
}
