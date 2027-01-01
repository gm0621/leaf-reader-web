import { categories } from './classify.js'
import { checkpoint } from './vault.js'

const requireValid=ok=>{if(!ok)throw Error('書目修補包格式有誤，未套用變更')}
const reason={topic:'主題與書目比對',edition:'同書或系列',reference:'公開書目核對',journal:'刊名與期別',folder:'來源分類與書名'}
const validTitle=t=>typeof t==='string'&&t.trim()&&t.length<=180&&!/[\u0000-\u001f]/.test(t)
export function reviewPatch(rows,s){
  requireValid(Array.isArray(rows)&&rows.length>0&&rows.length<=10000)
  const seen=new Set(),plan=[]
  for(const row of rows){
    const {id,category,from,cover,title,original,via}=row||{}
    requireValid(typeof id==='string'&&/^[a-f0-9]{64}$/.test(id)&&!seen.has(id))
    seen.add(id)
    requireValid(category||cover||title)
    if(category)requireValid(categories.includes(category)&&category!=='待分類'&&categories.includes(from)&&typeof via==='string'&&Object.hasOwn(reason,via))
    if(title)requireValid(validTitle(original)&&validTitle(title))
    if(cover)requireValid(cover==='original'||cover==='design')
    const b=s.book(id)
    if(!b)continue
    const entry=s.value('book/'+id)
    const change={id,gen:entry.gen}
    if(category&&category!==b.category&&b.category===from&&b.reason!=='手動指定'&&!s.value('category/'+entry.gen))
      change.subject={category,reason:reason[via],series:b.series||'',volume:b.volume||0}
    if(title&&original===b.title&&title!==original&&!s.value('profile/'+entry.gen))change.title=title
    if(cover&&!entry.cover)change.cover=cover
    if(change.subject||change.title||change.cover)plan.push(change)
  }
  return plan
}
export async function readPatch(entries,BlobWriter){
  const files=new Map(entries.map(e=>[e.filename,e]))
  requireValid(files.size===entries.length&&files.size<=501)
  const read=async(name,max,type)=>{
    const e=files.get(name)
    requireValid(e&&!e.encrypted&&!e.directory&&e.uncompressedSize>0&&e.uncompressedSize<=max)
    const data=await e.getData(new BlobWriter(type),{checkSignature:true})
    requireValid(data.size===e.uncompressedSize)
    return data
  }
  const manifest=JSON.parse(await (await read('leaf-patch.json',4*1024**2,'application/json')).text())
  requireValid(manifest.format==='gimmy-books-patch/1'&&Array.isArray(manifest.items))
  const rows=manifest.items
  reviewPatch(rows,{book:()=>null})
  const images=new Map()
  let bytes=0
  for(const item of rows)if(item.cover){
    const blob=await read('covers/'+item.id+'.jpg',150000,'image/jpeg')
    bytes+=blob.size
    requireValid(bytes<=24*1024**2)
    const a=new Uint8Array(await blob.slice(0,3).arrayBuffer())
    requireValid(a[0]===255&&a[1]===216&&a[2]===255)
    const image=await createImageBitmap(blob)
    const ok=image.width>0&&image.height>0&&image.width<=1200&&image.height<=1600
    image.close()
    requireValid(ok)
    images.set(item.id,blob)
  }
  requireValid(files.size===images.size+1)
  return {rows,images}
}
export async function applyPatch(s,{rows,images,preview,onProgress}){
  const getPlan=()=>{
    if(s.disconnected||s.store.offline||s.cache?.pending.size)throw Error('請先完成書庫同步')
    return reviewPatch(rows,s)
  }
  const plan=getPlan()
  if(!preview)return plan
  const signature=JSON.stringify(preview)
  const check=items=>{if(signature!==JSON.stringify(items))throw Error('書庫有變動，請重新匯入修補包並預覽')}
  check(plan)
  if(!plan.length)return
  const pics=plan.filter(p=>p.cover),saved=new Map()
  for(const p of pics){
    const blob=images.get(p.id)
    requireValid(blob?.type==='image/jpeg'&&blob.size>0&&blob.size<=150000)
  }
  await checkpoint(s,'repair')
  for(let i=0;i<pics.length;i+=3){
    const batch=await Promise.allSettled(pics.slice(i,i+3).map(async({id})=>{
      const asset=await s.store.write(images.get(id),id+'.jpg')
      saved.set(id,asset)
      onProgress?.(saved.size,pics.length)
    }))
    for(const result of batch)if(result.status==='rejected')throw result.reason
  }
  // Fetch other devices' changes after the upload. Preserve new source links
  // and stop if any proposed classification, edition or cover is now stale.
  await s.sync()
  check(getPlan())
  const changes=[]
  for(const {id,gen,subject,title,cover} of plan){
    if(subject)changes.push(['category/'+gen,subject])
    if(title)changes.push(['profile/'+gen,{title}])
    if(cover){
      const b=s.value('book/'+id)
      changes.push(['book/'+id,{...b,cover:saved.get(id),meta:{...b.meta,cover:1,coverOrigin:cover}}])
    }
  }
  await s.commit(changes)
  await s.remember()
}
