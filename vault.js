import { dayKey } from './journal.js'

const windowMs=30*86400000
const current=([key,row])=>row[2]!=null&&!key.startsWith('removed/')&&!key.startsWith('loan-note/')
const live=s=>[...s.records].filter(current).map(([k,r])=>[k,r[2]]).sort(([a],[b])=>a<b?-1:a>b?1:0)
const count=rows=>rows.filter(([k])=>k.startsWith('book/')).length
const json=value=>new Blob([JSON.stringify(value)],{type:'application/json'})
async function hash(blob){
  const bytes=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())
  return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('')
}
function week(date){
  const d=new Date(date)
  d.setDate(d.getDate()-(d.getDay()+6)%7)
  return dayKey(d)
}
export const kinds={day:'每日',week:'每週',manual:'手動',restore:'還原前',category:'分類前',merge:'版本整理前',repair:'批次修復前'}
export function retention(files){
  // Keep the latest successful copy in each local calendar period.
  const drop=[]
  for(const [kind,n,period] of [['day',7,t=>dayKey(new Date(t))],['week',4,week]]){
    const seen=new Set()
    for(const f of files.filter(x=>x.kind===kind).sort((a,b)=>b.at-a.at||a.id.localeCompare(b.id))){
      const key=period(f.at)
      if(seen.has(key)||seen.size>=n)drop.push(f)
      seen.add(key)
    }
  }
  const rolling=files.filter(f=>['category','restore','merge','repair'].includes(f.kind)).sort((a,b)=>b.at-a.at)
  return drop.concat(rolling.slice(12))
}
function guard(s){
  if(s.disconnected||s.store.offline)throw Error('請先重新連結書庫')
  if(s.cache?.pending.size)throw Error('請先完成本機待同步的紀錄')
}
export async function checkpoint(s,kind,at=Date.now()){
  guard(s)
  if(!Object.hasOwn(kinds,kind))throw Error('備份種類無效')
  const rows=live(s),total=count(rows)
  const body=json({format:'gimmy-books/1',at,kind,books:total,rows})
  const signature=await hash(body)
  const stamp=[kind,at,total,signature].join('.')
  const id=await s.store.putBackup(body,stamp,'吉米書房-'+kinds[kind]+'-'+dayKey(new Date(at))+'-'+at+'.json')
  // Never mutate the shelf unless a protective copy can be read back.
  if(await hash(await s.store.read(id))!==signature)throw Error('備份驗證失敗，請檢查儲存空間後重試')
  if(!['manual','week','day'].includes(kind)){
    // Apply the operation limit immediately, not only at the next daily sync.
    const files=await listing(s.store)
    for(const old of retention(files))if(!['week','day'].includes(old.kind)&&old.id!==id)
      await s.store.dropBackup(old.id)
  }
  return {id,kind,at,total,signature}
}
async function listing(store){
  const all=await store.backups()
  const list=[]
  for(const {id,stamp} of all){
    const [kind,at,total,signature]=String(stamp).split('.')
    if(Object.hasOwn(kinds,kind)&&/^\d{13}$/.test(at)&&/^\d+$/.test(total)&&/^[\da-f]{64}$/.test(signature))
      list.push({id,kind,at:+at,total:+total,signature})
  }
  return list.sort((a,b)=>b.at-a.at)
}
export async function daily(s,now=Date.now()){
  const today=dayKey(new Date(now))
  if(s.checkedDay===today||s.disconnected||s.cache?.pending.size||!s.store.backups)return
  const expired=[]
  for(const [key,row] of s.records)if(key.startsWith('removed/')&&row[2]&&now>=row[2].until)expired.push([key,null])
  if(expired.length)await s.commit(expired)
  if(![...s.records].some(([k,r])=>k.startsWith('book/')&&r[2]))return
  if(s.retryBackupAt>now)return
  try{
    const files=await listing(s.store)
    if(!files.some(f=>f.kind==='day'&&dayKey(new Date(f.at))===today))files.push(await checkpoint(s,'day',now))
    if(!files.some(f=>f.kind==='week'&&week(f.at)===week(now)))files.push(await checkpoint(s,'week',now))
    for(const f of retention(files))await s.store.dropBackup(f.id)
    s.checkedDay=today
    s.vaultError=''
  }catch(e){
    s.vaultError='自動備份未完成 · '+e.message
    s.retryBackupAt=now+60000
  }
}
function belongs(key,id,gen){
  const [kind,g,b]=key.split('/')
  return key==='book/'+id||kind==='member'&&b===id||
    ['progress','review','essay','mark','time','category','finish','profile','edition'].includes(kind)&&g===gen
}
function tombstone(s,id,all=live(s)){
  const gen=s.generation(id),rows=all.filter(([k])=>belongs(k,id,gen))
  return ['removed/'+id,{until:Date.now()+windowMs,title:s.book(id).title,rows}]
}
export async function recycle(s,id){
  guard(s)
  const bin=tombstone(s,id)
  const copies=[]
  if(bin[1].rows.some(([key])=>key.startsWith('essay/')||key.startsWith('mark/'))&&s.journal){
    const books=s.bookList(),data=s.journal(books),byId=new Map(books.map(b=>[b.id,b]))
    const clips=new Map(data.clips.map(m=>[m.id,m]))
    for(const e of data.essays)if(!e.sources&&(e.book===id||e.refs.some(k=>clips.get(k)?.book===id))){
      const {snapshots}=await import('./journal.js')
      copies.push(['notebook/'+e.id,{title:e.title,body:e.body,refs:e.refs,at:e.at,sources:snapshots(e,clips,byId)}])
    }
  }
  await s.commit([...copies,bin,...bin[1].rows.map(([key])=>[key,null])])
  await s.remember()
}
export async function recover(s,id){
  guard(s)
  const key='removed/'+id,value=s.value(key)
  if(s.book(id)||!(value?.until>Date.now()))throw Error('書籍已復原或超過保留期限')
  await s.commit([...value.rows.filter(([k])=>!k.startsWith('member/')||k.startsWith('member/shelf/')||s.value('list/'+k.split('/')[1])),[key,null]])
  await s.remember()
  return {book:s.book(id),duplicate:false}
}
export async function vault(s,{op,id,revision}){
  guard(s)
  if(op==='export')return json({format:'gimmy-books/1',at:Date.now(),kind:'export',rows:live(s)})
  if(op==='recover')return recover(s,id)
  if(op==='manual')await checkpoint(s,'manual')
  if(op==='retry'){s.checkedDay=null;s.retryBackupAt=0;await daily(s)}
  const files=await listing(s.store)
  if(['list','manual','retry'].includes(op)){
    const bin=[]
    for(const [key,row] of s.records)if(key.startsWith('removed/')&&row[2]?.until>Date.now()&&!s.book(key.slice(8))){
      const {until,title}=row[2]
      bin.push({until,title,id:key.slice(8)})
    }
    return {files,bin:bin.sort((a,b)=>b.until-a.until),error:s.vaultError,local:!!s.store.local}
  }
  const file=files.find(x=>x.id===id)
  if(!file)throw Error('找不到備份，請重新整理')
  const body=await s.store.read(file.id)
  if(await hash(body)!==file.signature)throw Error('備份內容已變動，已停止還原')
  const data=JSON.parse(await body.text())
  if(data.format!=='gimmy-books/1'||data.at!==file.at||!Array.isArray(data.rows)||count(data.rows)!==file.total)
    throw Error('無法驗證備份格式')
  const target=new Map(data.rows),before=live(s)
  const fingerprint=await hash(json(before))
  const remove=before.filter(([key])=>!target.has(key))
  const changes=data.rows.filter(([k,v])=>JSON.stringify(s.value(k))!==JSON.stringify(v))
  if(op==='preview')return {file,revision:fingerprint,current:count(before),gone:count(remove),changed:changes.length+remove.length}
  if(op!=='restore'||revision!==fingerprint)throw Error('書庫已變動，請重新預覽')
  if(!changes.length&&!remove.length)return
  await checkpoint(s,'restore')
  const bins=remove.filter(([key])=>key.startsWith('book/')).map(([key])=>tombstone(s,key.slice(5),before))
  for(const [key] of changes)if(key.startsWith('book/')&&s.value('removed/'+key.slice(5)))bins.push(['removed/'+key.slice(5),null])
  await s.commit([...remove.map(([k])=>[k,null]),...changes,...bins])
  await s.remember()
}
