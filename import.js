import { api, path, openPDF, flatten, el, web } from './common.js'
import { classify } from './classify.js'

function text(field) {
  if (!field) return ''
  if (typeof field==='number') return String(field)
  if (typeof field==='string') return field.trim()
  if (Array.isArray(field)) return field.map(text).filter(Boolean).join('、')
  return text(field.name||Object.values(field)[0])
}
export async function thumb(blob) {
  if (!blob || blob.size>15e6) return
  const img=new Image(), src=URL.createObjectURL(blob)
  try {
    img.src=src
    await img.decode()
    const c=el('canvas')
    c.width=290
    c.height=Math.min(550,Math.round(img.height*290/img.width))
    c.getContext('2d').drawImage(img,0,0,c.width,c.height)
    return await new Promise(r=>c.toBlob(r,'image/jpeg',.78))
  } finally { URL.revokeObjectURL(src) }
}
async function pdfMeta(file) {
  const {doc}=await openPDF(file)
  try {
    const {info}=await doc.getMetadata()
    const p=await doc.getPage(1)
    const excerpt=(await p.getTextContent()).items.map(i=>i.str).join(' ').slice(0,2500)
    let cover
    try {
      const c=el('canvas'), v=p.getViewport({scale:Math.min(290/p.getViewport({scale:1}).width,550/p.getViewport({scale:1}).height)})
      c.width=v.width; c.height=v.height
      await p.render({canvasContext:c.getContext('2d'),viewport:v}).promise
      cover=await new Promise(r=>c.toBlob(r,'image/jpeg',.78))
    } catch {}
    return {title:text(info.Title),author:text(info.Author),publisher:text(info.Publisher),isbn:text(info.ISBN)||excerpt.match(/ISBN[\s:-]*[\d-]{10,17}[Xx]?/i)?.[0],subject:text([info.Subject,info.Keywords]),excerpt,cover}
  } finally { await doc.loadingTask.destroy() }
}
async function ebookMeta(file) {
  const {makeBook}=await import('./foliate/view.js')
  const doc=await makeBook(file)
  try {
    if (!doc.sections?.length) throw Error('無法取得章節')
    const m=doc.metadata||{}
    const series=[].concat(m.belongsTo?.series||[])[0]
    const number=Number(series?.position)
    let excerpt='',cover
    for(const section of doc.sections.slice(0,3)) {
      if (section.size>2000000 || excerpt.length>=2000) break
      try {
        const page=await section.createDocument()
        excerpt+=' '+(page.body?.textContent||'').slice(0,2000)
      } catch {}
    }
    try { cover=await thumb(await doc.getCover?.()) } catch {}
    return {title:text(m.title),author:text(m.author),publisher:text(m.publisher),published:text(m.published),isbn:text(m.identifier),subject:text(m.subject),description:text(m.description).slice(0,1800),
      series:text(series?.name).slice(0,180),volume:Number.isInteger(number)&&number>0&&number<=99999?number:0,
      toc:flatten(doc.toc).slice(0,40).map(i=>i.label).join(' '),excerpt,cover}
  } finally { doc.destroy?.() }
}

export const readMetadata=file=>file.name.toLowerCase().endsWith('.pdf')?pdfMeta(file):ebookMeta(file)
export async function digest(blob){
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))].map(n=>n.toString(16).padStart(2,'0')).join('')
}
export async function importBook(file,books,sample,source) {
  const format=file.name.split('.').pop().toLowerCase()
  if(!['epub','pdf','mobi'].includes(format)) throw Error('只支援 EPUB、PDF、MOBI')
  if (!file.size || file.size>256*1024*1024) throw Error('請選擇 256 MB 以內的非空白書檔')
  const id=await digest(file)
  if(source?.hash&&source.hash!==id)throw Error('檔案已變動，請稍後更新書架')
  const old=books.find(b=>b.id===id)
  if (old) return {book:old,duplicate:true}
  const filename=file.name.replace(/\.[^.]+$/,'')
  let meta
  try {
    if (format==='mobi') {
      const header=new DataView(await file.slice(0,86).arrayBuffer())
      const offset=header.getUint32(78)+12
      if (new DataView(await file.slice(offset,offset+2).arrayBuffer()).getUint16(0)) throw Error()
    }
    meta=await readMetadata(file)
  } catch (e) { console.error('Import',e.message);throw Error('無法解析，請確認檔案完整且沒有加密或 DRM') }
  const title=(sample?.title||meta.title||filename).slice(0,180)
  const author=(sample?'吉米書房試讀':meta.author).slice(0,180)
  const { category,reason } = classify({...meta,title,filename,subject:sample?.subject||meta.subject})
  const enc=s=>encodeURIComponent(s.toWellFormed())
  const result=await api('/api/books/'+id,{method:'PUT',body:file,cover:meta.cover,metadata:meta,source,headers:{
    'X-Title':enc(title),'X-Author':enc(author),'X-Format':format,'X-Category':enc(category),'X-Reason':enc(reason),
    'X-Series':enc(meta.series||''),'X-Volume':String(meta.series?meta.volume:0)
  }})
  if (!web && !result.duplicate && meta.cover?.size && meta.cover.size<=150000) {
    try {
      await api(path(result.book)+'/cover',{method:'PUT',body:meta.cover})
      result.book.cover=1
    } catch {}
  }
  return result
}
