import { api, button, dialog, closeDialog, el, $ } from './common.js'
import { categories } from './classify.js'

// A close task from a cancelled import can arrive after a second picker opens.
function whenClosed(resolve){
  const modal=$('dialog')
  function onclose(){
    if(modal.open)return
    modal.removeEventListener('close',onclose)
    resolve(false)
  }
  modal.addEventListener('close',onclose)
}
function confirmImport(total,added,destination){
  return new Promise(resolve=>{
    const finish=value=>{resolve(value);closeDialog()}
    dialog('匯入私人書庫',el('p',destination+'\n共 '+total+' 本，將新增 '+added+' 本。重複的書與筆記會保留現有版本。'),
      el('p','書檔、封面、分類、進度與筆記會一起匯入。過程中請保持畫面開啟，若中斷可重新選取同一包。'),
      button('取消',()=>finish(false)),button('確認匯入 '+added+' 本',()=>finish(true),'primary'))
    whenClosed(resolve)
  })
}
const hex=bytes=>[...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('')
const check=ok=>{if(!ok)throw Error('搬移包格式有誤，請從原始書庫重新匯出')}
export async function catalog(entries,BlobWriter,books,onProgress){
  const {mode,location,offline}=await api('/api/session')
  if(mode!=='Google Drive'||offline)throw Error('請先連結 Google Drive')
  const files=new Map(entries.map(f=>[f.filename,f]))
  const read=async(name,max)=>{
    const f=files.get(name)
    check(f&&!f.directory&&!f.encrypted&&f.uncompressedSize>0&&f.uncompressedSize<=max)
    const b=await f.getData(new BlobWriter(),{checkSignature:true})
    check(b.size===f.uncompressedSize)
    return b
  }
  const manifest=JSON.parse(await (await read('leaf-catalog.json',8*1024*1024)).text())
  check(manifest.version===1&&Array.isArray(manifest.books)&&manifest.books.length>0&&manifest.books.length<=3000)
  const seen=new Set(),known=new Set(books.map(b=>b.id))
  const items=manifest.books.map(m=>{
    const {id,title,author,format,bytes,category,source}=m
    check(typeof id==='string'&&/^[0-9a-f]{64}$/.test(id)&&!seen.has(id)&&typeof source==='string'&&/^[-\w]{6,180}$/.test(source))
    check([title,author].every(s=>typeof s==='string'&&s.length<=180)&&title.trim()&&categories.includes(category))
    check(['epub','pdf','mobi'].includes(format)&&Number.isSafeInteger(bytes)&&bytes>0&&bytes<=256*1024*1024)
    seen.add(id)
    const cover=async()=>{
      if(!m.cover)return
      const blob=await read('covers/'+id+'.jpg',150000)
      check(hex(await blob.slice(0,3).arrayBuffer())==='ffd8ff')
      return blob
    }
    return {id,title,author,format,bytes,category,source,cover}
  })
  const count=items.filter(m=>!known.has(m.id)).length
  if(!count)return {added:0,skipped:items.length}
  const ok=await new Promise(resolve=>{
    dialog('匯入雲端書目',el('p',location),el('p','新增 '+count+' 本，書名、分類與封面會存到私人書庫，略過已有書籍。'),
      el('p','此書目包不含書檔。原書放在「吉米書房」第一層後才能閱讀，請保持頁面開啟。'),
      button('取消',closeDialog),button('確認匯入書目',()=>{resolve(true);closeDialog()},'primary'))
    whenClosed(resolve)
  })
  if(!ok)return {added:0,skipped:0}
  return api('/api/catalog',{method:'PUT',items,onProgress:n=>onProgress(n,items.length)})
}
export async function unpack(entries,BlobWriter,books){
  const lookup=new Map(entries.map(e=>[e.filename,e]))
  const read=async(name,max)=>{
    const e=lookup.get(name)
    check(e&&!e.directory&&!e.encrypted&&e.uncompressedSize>0&&e.uncompressedSize<=max)
    return e.getData(new BlobWriter(),{checkSignature:true})
  }
  const index=JSON.parse(await (await read('leaf-library.json',64*1024*1024)).text())
  check(index.version===1&&Array.isArray(index.books)&&index.books.length>0)
  const known=new Set(books.map(b=>b.id)),seen=new Set()
  const {location}=await api('/api/session')
  const list=index.books.map(({book,marks=[]})=>{
    check(/^[a-f0-9]{64}$/.test(book.id)&&!seen.has(book.id)&&['epub','pdf','mobi'].includes(book.format))
    seen.add(book.id)
    check(['title','author','category','reason','series'].every(k=>typeof book[k]==='string'&&book[k].length<=300))
    check(categories.includes(book.category)&&Number.isSafeInteger(book.volume)&&book.volume>=0)
    check(Array.isArray(marks)&&marks.every(m=>/^[a-f0-9-]{36}$/.test(m.id)&&m.anchor&&typeof m.quote==='string'&&typeof m.note==='string'))
    return {name:book.title,restore:async()=>{
      if(known.has(book.id))return {book,duplicate:true}
      const body=await read('books/'+book.id+'.'+book.format,256*1024*1024)
      check(book.bytes===body.size&&hex(await crypto.subtle.digest('SHA-256',await body.arrayBuffer()))===book.id)
      const cover=book.cover?await read('covers/'+book.id+'.jpg',150000):undefined
      return api('/api/books/'+book.id,{method:'PUT',body,cover,restore:{book,marks}})
    }}
  })
  const missing=[...seen].filter(id=>!known.has(id)).length
  if(!missing)return list
  return await confirmImport(list.length,missing,location)?list:[]
}

export async function importPatch(entries,BlobWriter,onProgress){
  const {readPatch}=await import('./metadata-patch.js')
  const data=await readPatch(entries,BlobWriter)
  const preview=await api('/api/metadata-patch',{method:'PUT',rows:data.rows})
  if(!preview.length)return '書目已是最新，或沒有符合的書籍'
  const totals=new Map()
  let covers=0,designs=0,titles=0,topics=0
  for(const row of preview){
    if(row.subject){
      const c=row.subject.category
      totals.set(c,1+(totals.get(c)||0))
      topics++
    }
    if(row.title)titles++
    if(row.cover==='original')covers++
    if(row.cover==='design')designs++
  }
  const counts='分類 '+topics+' 本、書名 '+titles+' 本、原封面 '+covers+' 張、書房設計書衣 '+designs+' 張'
  const ok=await new Promise(resolve=>{
    const details=el('details')
    details.append(el('summary','查看各類數量'),el('p',[...totals].map(([c,n])=>c+' '+n).join('、')))
    dialog('匯入書目修補包',el('p','將更新 '+preview.length+' 本。'+counts+'。'),
      ...(topics?[details]:[]),el('p','套用前會建立備份。保留手動分類、原有封面、進度與筆記。請只匯入可信任的修補包。'),
      button('取消',closeDialog),button('備份並套用',()=>{resolve(true);closeDialog()},'primary'))
    whenClosed(resolve)
  })
  if(!ok)return '已取消修補'
  onProgress(0,covers+designs)
  await api('/api/metadata-patch',{method:'PUT',...data,preview,onProgress})
  return '已修補 '+preview.length+' 本，'+counts
}
