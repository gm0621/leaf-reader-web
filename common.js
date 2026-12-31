export const $ = id=>document.getElementById(id)
export const el = (tag,text,cls)=>{
  const n=document.createElement(tag)
  if (text!=null) n.textContent=text
  if (cls) n.className=cls
  return n
}
export function button(text,fn,cls) {
  const b=el('button',text,cls)
  b.onclick=safe(fn)
  return b
}
let timer
export function toast(text) {
  $('toast').textContent=text
  $('toast').hidden=false
  clearTimeout(timer)
  timer=setTimeout(()=>$('toast').hidden=true,3800)
}
export const safe = fn => async (...args)=>{
  try { return await fn(...args) }
  catch(e) { toast(e.message||'操作失敗，請再試一次') }
}
export function dialog(title,...children) {
  $('dialog').querySelector('h2').textContent=title
  $('content').replaceChildren(...children)
  if (!$('dialog').open) $('dialog').showModal()
}
export const closeDialog=()=>$('dialog').close()
$('dialog').querySelector('button').onclick=closeDialog
export const path = b=>'/api/books/'+b.id
export const web = document.querySelector('meta[name="leaf-mode"]')?.content==='pages'
export async function api(url,options={}) {
  if (web) return (await import('./web-library.js')).dispatch(url,options)
  const {method='GET',headers={},body,blob=false,keepalive=false}=options
  let response
  try {
    response=await fetch(url,{method,headers:{'X-Leaf':'1',...headers},body,keepalive,signal:AbortSignal.timeout(method==='PUT' && body instanceof File?600000:120000)})
  } catch { throw Error('無法連到書庫，請確認網路或 NAS 是否開啟') }
  if (!response.ok) {
    const data=await response.json().catch(()=>({}))
    throw Object.assign(Error(data.error||'書庫連線失敗'),{status:response.status,data})
  }
  return blob?response.blob():response.json()
}
export const put=(url,data,keepalive=false)=>api(url,{method:'PUT',body:JSON.stringify(data),keepalive})
export function flatten(toc) {
  return (toc||[]).flatMap(x=>[x,...flatten(x.subitems)])
}
export async function openPDF(file) {
  const pdf=await import('./pdf/pdf.min.mjs')
  const root=new URL('./pdf/',import.meta.url).href
  pdf.GlobalWorkerOptions.workerSrc=root+'pdf.worker.min.mjs'
  const doc=await pdf.getDocument({data:new Uint8Array(await file.arrayBuffer()),cMapUrl:root+'cmaps/',
    cMapPacked:true,standardFontDataUrl:root+'standard_fonts/',wasmUrl:root+'wasm/',iccUrl:root+'iccs/',
    isEvalSupported:false,enableXfa:false}).promise
  return {pdf,doc}
}
export function percent(f) { return Math.round(Math.max(0,Math.min(1,f||0))*100)+'%' }
