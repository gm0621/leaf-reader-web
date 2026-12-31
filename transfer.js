import { api, button, dialog, closeDialog, el, $ } from './common.js'
import { categories } from './classify.js'

function confirmImport(total,added,destination){
  return new Promise(resolve=>{
    const finish=value=>{resolve(value);closeDialog()}
    dialog('匯入私人書庫',el('p',destination+'\n共 '+total+' 本，將新增 '+added+' 本。重複的書與筆記會保留現有版本。'),
      el('p','書檔、封面、分類、進度與筆記會一起匯入。過程中請保持畫面開啟，若中斷可重新選取同一包。'),
      button('取消',()=>finish(false)),button('確認匯入 '+added+' 本',()=>finish(true),'primary'))
    $('dialog').addEventListener('close',()=>resolve(false),{once:true})
  })
}
const hex=bytes=>[...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('')
const check=ok=>{if(!ok)throw Error('搬移包格式有誤，請從原始書庫重新匯出')}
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
