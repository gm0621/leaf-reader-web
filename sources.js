import { $,api,el,button,dialog,closeDialog,toast } from './common.js'
import { extra,duplicates } from './library-model.js'
import { checkpoint } from './vault.js'
import { classify } from './classify.js'

const hash=id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id)
const text=s=>String(s||'').trim().slice(0,180)
const ask=(op,params={})=>api('/api/nas',{op,params})
const write=opts=>api('/api/link-sources',{method:'PUT',...opts})
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
export function from(b,filter,cached){
  return !filter||(filter==='cache'?cached.has(b.id):filter==='both'?b.drive&&b.nas:b[filter])
}
export const label=b=>b.nas?(b.drive?'Drive ＋ NAS':'NAS')+(b.missing?' · 未找到':''):b.drive?'Google Drive':''

async function fresh(s,record,withCovers){
  const {id,format,bytes}=record
  const title=text(record.title)||text(record.filename)
  if(!hash(id)||!title||!['epub','pdf','mobi'].includes(format)||!Number.isSafeInteger(bytes)||bytes<1||bytes>268435456)
    throw Error('NAS 書目格式不符，原書已保留')
  const {category,reason}=classify({title,filename:text(record.filename),subject:text(record.subject)})
  const volume=Number(record.volume)
  const meta={id,format,bytes,title,author:text(record.author),category,reason,...extra(record),
    series:text(record.series),volume:Number.isInteger(volume)&&volume>0&&volume<100000?volume:0,
    created:Date.now(),touched:0,position:null,cover:0,linked:true}
  let cover
  if(withCovers&&typeof record.cover==='string'&&record.cover.length<=43000&&record.cover.startsWith('/9j/')){
    const img=Uint8Array.from(atob(record.cover),c=>c.charCodeAt(0))
    cover=await s.store.write(new Blob([img],{type:'image/jpeg'}),id+'.jpg')
    meta.cover=1
  }
  // No path, original, or connection secret is committed to Drive.
  return {meta,gen:crypto.randomUUID(),nas:true,cover}
}

// A second source never replaces a book, generation, profile or progress row.
export async function linkBatch(s,{records=[],links=[],missing=[],group=false,withCovers=true}){
  const changes=[],added=[],linked=[]
  for(const link of links){
    const {id}=link,entry=s.value('book/'+id)
    if(!hash(id)||!entry)continue
    if(link.drive){
      if(entry.source||entry.file||link.drive.hash!==id||!/^[-\w]{6,180}$/.test(link.drive.id))continue
      changes.push(['book/'+id,{...entry,source:{id:link.drive.id,hash:id}}])
    }else{
      if(entry.nas&&!entry.missing)continue
      changes.push(['book/'+id,{...entry,nas:true,missing:false}])
    }
    linked.push(id)
  }
  for(const id of missing){
    const entry=s.value('book/'+id)
    if(entry?.nas&&!entry.missing)changes.push(['book/'+id,{...entry,missing:true}])
  }
  for(let i=0;i<records.length;i+=4){
    await Promise.all(records.slice(i,i+4).map(async item=>{
      if(s.book(item.id)||s.value('removed/'+item.id)?.until>Date.now())return
      const entry=await fresh(s,item,withCovers)
      changes.push(['book/'+item.id,entry])
      added.push(item.id)
    }))
  }
  if(group){
    // Only pair unambiguous different formats with a matching author,
    // title and volume. Never regroup a manually split or edited edition.
    const pairs=duplicates(s.bookList()).map(x=>x.items)
    const counts=new Map()
    for(const pair of pairs)for(const b of pair)counts.set(b.id,(counts.get(b.id)||0)+1)
    const clean=v=>text(v).normalize('NFKC').replace(/\s/g,'').toLowerCase()
    for(const [a,b] of pairs){
      if(a.format===b.format||!(a.nas&&b.drive||a.drive&&b.nas)||
         [a,b].some(x=>!x.author||x.category==='雜誌'||x.edition||counts.get(x.id)!==1||s.row('edition/'+s.generation(x.id)))||
         clean(a.title)!==clean(b.title)||clean(a.author)!==clean(b.author)||clean(a.series)!==clean(b.series)||
         (a.volume||0)!==(b.volume||0)||(a.isbn&&b.isbn&&a.isbn!==b.isbn))continue
      const preferred=[a,b].sort((x,y)=>(y.touched||0)-(x.touched||0)||Number(y.drive)-Number(x.drive))[0]
      const value={id:crypto.randomUUID(),preferred:preferred.id}
      for(const x of [a,b])changes.push(['edition/'+s.generation(x.id),value])
    }
  }
  if(group&&changes.length)await checkpoint(s,'merge')
  if(changes.length)await s.commit(changes)
  return {added,linked,changed:changes.length}
}

export async function indexIDs(info){
  const ids=new Set()
  let after=''
  for(;;){
    const page=await ask('list',{revision:info.revision,after})
    if(!Array.isArray(page.ids)||page.ids.length>1000||page.more&&!page.ids.length)throw Error('NAS 清單不完整')
    for(const id of page.ids){
      if(!hash(id)||id<=after)throw Error('NAS 索引有變動，請再更新一次')
      after=id
      ids.add(id)
    }
    if(!page.more)break
  }
  if(ids.size!==info.unique)throw Error('NAS 清單不完整，請再更新一次')
  return ids
}
export async function scanNas(books,driveLinks,display,stopped){
  let dirty=false
  const save=async opts=>{
    const result=await write(opts)
    dirty||=!!result.changed
    return result
  }
  try{
    if(driveLinks.length)await save({links:driveLinks})
    let info=await ask('status')
    if(!info.paired)return {dirty,message:''}
    if(!info.online)return {dirty,message:'NAS 離線，保留原書目'}
    info=await ask('scan')
    while(info.running){
      display('NAS 正在整理書目 · 已檢查 '+info.processed+' 個檔案')
      if(stopped())return {dirty,message:'已停止同步，NAS 會完成本次本機索引'}
      await sleep(2500)
      info=await ask('status')
      if(!info.online)throw Error('NAS 連線中斷')
    }
    if(info.failed||!info.revision)throw Error('NAS 索引未完成，請核對掛載目錄與唯讀權限')
    const quota=await api('/api/quota').catch(()=>null)
    const low=[warning(quota?.used,quota?.capacity)&&'Drive',warning(info.capacity-info.free,info.capacity)&&'NAS'].filter(Boolean)
    const ids=await indexIDs(info)
    const known=new Map(books.map(b=>[b.id,b]))
    const links=[],missing=[],newIDs=[]
    for(const id of ids){
      const b=known.get(id)
      if(!b)newIDs.push(id)
      else if(!b.nas||b.missing)links.push({id})
    }
    // An empty mount or partial listing must never remove the last working catalog.
    if(ids.size&&!info.skipped)for(const b of books)if(b.nas&&!b.missing&&!ids.has(b.id))missing.push(b.id)
    if(stopped())return {dirty,message:'已停止同步'}
    if(links.length||missing.length)await save({links,missing})
    let added=0,withCovers=true
    if(newIDs.length){
      if(quota?.capacity){
        const free=quota.capacity-quota.used
        if(free<newIDs.length*1600+1048576)throw Error('Drive 剩餘空間不足，暫停新增書目')
        withCovers=free>Math.max(quota.capacity*.05,newIDs.length*35000+10485760)
      }
    }
    for(let i=0;i<newIDs.length;i+=100){
      const records=[]
      for(let j=i;j<Math.min(i+100,newIDs.length);j+=20){
        if(stopped())return {dirty,message:'已停止，NAS 已新增 '+added+' 本'}
        display('NAS 書目與封面 '+j+' / '+newIDs.length,j,newIDs.length)
        const batch=newIDs.slice(j,j+20)
        const {items}=await ask('details',{ids:batch,revision:info.revision})
        if(items.length!==batch.length||items.some((x,k)=>x.id!==batch[k]))throw Error('NAS 索引已更新，請重試')
        records.push(...items)
      }
      if(stopped())return {dirty,message:'已停止，NAS 已新增 '+added+' 本'}
      added+=(await save({records,withCovers})).added.length
    }
    if(dirty||ids.size)await save({group:true})
    return {dirty,message:'NAS 新增 '+added+' 本，重複 '+(info.count-info.unique)+' 本，跨來源連結 '+links.length+
      ' 本'+(info.skipped?'，無法處理 '+info.skipped+' 個':'')+(missing.length?'，未找到 '+missing.length+' 本，保留紀錄':'')+
      (info.count===0?'，目錄空白，請檢查掛載':'')+(!withCovers?'，空間有限已略過縮圖':'')+
      (low.length?'　'+low.join('、')+' 剩餘空間不足一成，請查看「來源與空間」':'')}
  }catch(e){return {dirty,message:'NAS 同步未完成 · '+e.message,error:true}}
}

const bytes=n=>{
  if(!n)return '0 B'
  const i=Math.min(4,Math.floor(Math.log(n)/Math.log(1024)))
  return Number((n/1024**i).toFixed(2))+' '+['B','KB','MB','GB','TB'][i]
}
export const warning=(used,total)=>total>0&&used/total>=.9
function volume(title,used,total,info){
  const box=el('section',null,'spaceCard')
  const top=el('div')
  const ratio=total?Math.min(100,Math.round(100*used/total)):0
  top.append(el('b',title),el('span',total?ratio+'%':'用量未知'))
  box.append(top)
  if(total){
    const meter=el('progress')
    meter.max=total;meter.value=used
    meter.setAttribute('aria-label',title)
    box.append(meter,el('span','剩餘 '+bytes(Math.max(0,total-used))+' ／ '+bytes(total)))
    if(warning(used,total)){
      box.classList.add('spaceLow')
      box.append(el('strong','空間只剩一成以下，請預留同步空間。'))
    }
  }
  box.append(el('small',info))
  return box
}
function invitation(){
  const note=el('p','配對檔可讓一台連接程式提供指定資料夾中的書。僅能交給你的 NAS，請勿轉傳。')
  const issue=button('產生配對檔',async()=>{
    issue.disabled=true
    try{
      const {pair,deadline}=await ask('pair')
      const a=el('a','下載 pair.json','primary')
      const href=URL.createObjectURL(new Blob([JSON.stringify({pair})],{type:'application/json'}))
      a.href=href;a.download='pair.json'
      const clear=()=>URL.revokeObjectURL(href)
      $('dialog').addEventListener('close',clear,{once:true})
      setTimeout(clear,600000)
      dialog('放入配對檔',el('p','請在 '+new Date(deadline).toLocaleTimeString('zh-TW')+' 前，把檔案放入連接程式的私人索引目錄（/state），不要放進 Ebooks。成功後程式會自動移除配對檔。'),
        a,button('查看連線',()=>$('sourcePanel').click(),'softAction'))
    }finally{issue.disabled=false}
  },'primary')
  dialog('連接 NAS',note,issue,button('取消',closeDialog))
}
function disconnect(){
  dialog('解除 NAS 配對？',el('p','這會停止所有裝置從 NAS 取書。已下載的副本、書目、進度與筆記都會保留。'),
    button('確認解除',async()=>{await ask('disable');closeDialog();toast('已解除 NAS 配對')},'danger'),button('取消',closeDialog))
}
export async function storagePanel(books,cached){
  const host=el('div',null,'spacePanel')
  host.append(el('p','正在核對來源與容量…'))
  dialog('來源與空間',host)
  const [n,q,d]=await Promise.allSettled([ask('status'),api('/api/quota'),navigator.storage?.estimate?.()])
  if(!host.isConnected||!$('dialog').open)return
  const info=n.value,quota=q.value,device=d.value
  const count=key=>books.filter(b=>b[key]).length
  const total=books.filter(b=>cached.has(b.id)).reduce((sum,b)=>sum+b.bytes,0)
  host.replaceChildren(el('p','共 '+books.length+' 個版本 · 其中 '+books.filter(b=>b.drive&&b.nas).length+' 個版本有雙來源'))
  host.append(volume('Google Drive',quota?.used,quota?.capacity,'含其他 Google 服務的總用量。書房有 '+count('drive')+' 個雲端版本。'))
  const title=!info?'未連線':!info.paired?'尚未配對':info.online?'已連線':'離線'
  const nas=volume('NAS · '+title,info?.capacity-info?.free,info?.capacity,info?.online?
    '掛載卷宗總用量 · 索引 '+(info.count||0)+' 個書檔，共 '+bytes(info.bytes)+(info.skipped?'，略過 '+info.skipped+' 個無法讀取的項目':''):
    '書房保留 '+count('nas')+' 個 NAS 版本。未連線時仍可讀已下載的書或相同的 Drive 版本。')
  if(info?.running)nas.append(el('span','已檢查 '+info.processed+' 個檔案'))
  if(info?.failed)nas.append(el('strong','掃描未完成，請核對唯讀掛載。'))
  if(info?.paired){
    if(info.online)nas.append(button('更新雙來源書架',()=>{closeDialog();$('refresh').click()},'primary'))
    nas.append(button('解除配對',disconnect,'softAction'))
  }else if(info)nas.append(button('連接 NAS',invitation,'primary'))
  else nas.append(el('small',n.reason?.message||'服務無法使用'))
  const local=volume('這台裝置',device?.usage,device?.quota,'瀏覽器估計用量。已下載的原書約 '+bytes(total)+'，不含封面與索引。')
  local.append(button('管理離線書籍',()=>{closeDialog();$('offlineAction').click()},'softAction'))
  host.append(nas,local,el('small','讀取順序為本機快取、Google Drive，再嘗試內容完全相符的 NAS 原書。NAS 專屬書籍僅供書主閱讀。'),
    button('重新檢查',()=>storagePanel(books,cached),'softAction'))
}
