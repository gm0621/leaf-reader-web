// Dates are local calendar days, including on a flight or an offline device.
export function dayKey(date=new Date()) {
  const pad=n=>String(n).padStart(2,'0')
  return [date.getFullYear(),pad(date.getMonth()+1),pad(date.getDate())].join('-')
}
function dateOK(s){
  return typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&dayKey(new Date(s+'T12:00:00'))===s
}
export function activityChange(item,gen) {
  const {kind,day,value,session,at}=item
  if(dateOK(day)){
    if(kind==='goal'&&Number.isInteger(value)&&value>=1&&value<=999)
      return ['goal/'+day.slice(0,4),value]
    const uuid=s=>typeof s==='string'&&/^[0-9a-f-]{36}$/.test(s)
    const hash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)
    const str=(s,n)=>typeof s==='string'&&s.length<=n
    if(kind==='plan'&&uuid(item.id)&&str(value?.title,100)&&value.title.trim()&&
      Number.isInteger(value.minutes)&&value.minutes>=1&&value.minutes<=600&&
      dateOK(value.start)&&dateOK(value.end)&&value.start<=value.end&&
      Array.isArray(value.books)&&value.books.length>0&&value.books.length<=100&&value.books.every(hash))
      return ['plan/'+item.id,{title:value.title.trim(),minutes:value.minutes,start:value.start,end:value.end,
        books:[...new Set(value.books)],archived:!!value.archived,at:Date.now()}]
    if(kind==='notebook'&&uuid(item.id)&&str(value?.title,100)&&value.title.trim()&&str(value.body,30000)&&
      Array.isArray(value.sources)&&value.sources.length<=100&&value.sources.every(s=>hash(s?.book)&&
        (!s.id||uuid(s.id))&&str(s.title,240)&&str(s.label,160)&&str(s.quote,1500)&&
        (s.i==null||Number.isSafeInteger(s.i)&&s.i>=0)&&(!s.offset||Number.isSafeInteger(s.offset)&&s.offset>=0))){
      const sources=value.sources.map(({book,id,title,label,quote,i,offset,remote})=>({book,id,title,label,quote,i,offset,remote:!!remote}))
      return ['notebook/'+item.id,{title:value.title.trim(),body:value.body,sources,refs:sources.map(s=>s.id).filter(Boolean),at:Date.now()}]
    }
    if(!gen)throw Object.assign(Error('書籍已移除'),{status:404})
    if(kind==='review'&&uuid(item.id)&&typeof value.star==='boolean'&&Number.isInteger(value.level)&&value.level>=0&&value.level<=5&&(!value.due||dateOK(value.due)))
      return ['review/'+gen+'/'+item.id,{star:value.star,level:value.level,due:value.due||''}]
    if(kind==='essay'&&uuid(item.id)&&typeof value.title==='string'&&value.title.trim()&&value.title.length<=100&&
      typeof value.body==='string'&&value.body.length<=30000&&Array.isArray(value.refs)&&value.refs.length<=100&&value.refs.every(uuid))
      return ['essay/'+gen+'/'+item.id,{title:value.title.trim(),body:value.body,refs:value.refs,at:Date.now()}]
    if(kind==='finish'&&typeof value==='boolean')return ['finish/'+gen,value?day:null]
    if(kind==='time'&&Number.isSafeInteger(value)&&value>0&&value<=90000000&&Number.isSafeInteger(at)&&
       typeof session==='string'&&/^[a-f0-9-]{36}$/.test(session))
      return ['time/'+gen+'/'+session+'/'+day,{ms:value,at}]
  }
  throw Object.assign(Error('閱讀紀錄格式有誤'),{status:400})
}

// Project one already loaded index, never request each book's notes separately.
export function journal(entries,ids){
  const result={plans:[],reviews:{},essays:[],sessions:[],smart:[],stats:{},clips:[],days:{},finished:{},goals:{},last:{}}
  for(const [key,v] of entries){
    if(!v)continue
    const [kind,gen,,day]=key.split('/')
    if(kind==='goal'&&/^\d{4}$/.test(gen)){result.goals[gen]=v;continue}
    if(kind==='smart'){result.smart.push({...v,id:gen});continue}
    if(kind==='notebook'){result.essays.push({...v,id:gen});continue}
    if(kind==='plan'){result.plans.push({...v,id:gen});continue}
    const book=ids.get(gen)
    if(!book)continue
    const stats=result.stats[book]??={ms:0,quotes:0,notes:0,bookmarks:0}
    if(kind==='review')result.reviews[key.split('/')[2]]=v
    if(kind==='essay')result.essays.push({...v,id:key.split('/')[2],book})
    if(kind==='mark'){
      if(v.anchor?.kind==='bookmark')stats.bookmarks++
      else{
        if(v.quote)stats.quotes++
        if(v.note)stats.notes++
      }
    }
    if(kind==='mark'&&v.anchor?.kind!=='bookmark')result.clips.push({book,id:v.id,color:v.anchor?.color,tags:v.anchor?.tags,quote:v.quote,note:v.note,label:v.label??v.anchor?.label,location:v.anchor?.page?'第 '+v.anchor.page+' 頁':v.anchor?.cfi,updated:v.updated})
    if(kind==='finish')result.finished[book]=v
    if(kind==='time'&&dateOK(day)&&Number.isFinite(v.ms)){
      result.sessions.push({book,day,ms:v.ms})
      stats.ms+=v.ms
      result.days[day]=(result.days[day]||0)+v.ms
      result.last[book]=Math.max(result.last[book]||0,v.at)
    }
  }
  // A v2 copy takes precedence even after restoring a legacy book.
  const independent=new Set(result.essays.filter(e=>e.sources).map(e=>e.id))
  result.essays=result.essays.filter(e=>e.sources||!independent.has(e.id))
  result.plans.sort((a,b)=>b.at-a.at)
  result.clips.sort((a,b)=>b.updated-a.updated)
  return result
}
export function report(data,today=new Date()){
  const cursor=new Date(today)
  cursor.setHours(12,0,0,0)
  const day=dayKey(cursor),year=day.slice(0,4)
  const week=[]
  for(let i=0;i<7;i++){
    const key=dayKey(cursor),ms=data.days[key]||0
    week.unshift({day:key,ms})
    cursor.setDate(cursor.getDate()-1)
  }
  // Give the reader until the end of today to continue yesterday's streak.
  let streak=0
  cursor.setTime(today.getTime())
  cursor.setHours(12,0,0,0)
  if(!data.days[day])cursor.setDate(cursor.getDate()-1)
  while(data.days[dayKey(cursor)]>0){
    streak++
    cursor.setDate(cursor.getDate()-1)
  }
  return {day,year,week,streak,goal:data.goals[year]||12,
    done:Object.keys(data.finished).filter(id=>data.finished[id].startsWith(year+'-'))}
}

// A session owns its counters. Replaying a checkpoint replaces that session's
// total, so a reconnect or another browser cannot double-count a retry.
export class ReadingClock {
  constructor(save){
    this.session=crypto.randomUUID()
    this.save=save
    this.totals=new Map()
    this.unsaved=new Map()
    this.writes=Promise.resolve()
  }
  tick(now,engaged=false){
    if(this.last!=null&&now>this.last){
      const end=Math.min(now,this.until)
      let t=this.last
      while(t<end){
        const date=new Date(t),day=dayKey(date)
        date.setHours(24,0,0,0)
        const stop=Math.min(end,date.getTime())
        const value=(this.totals.get(day)||0)+stop-t
        this.totals.set(day,value)
        this.unsaved.set(day,{kind:'time',day,value,at:stop,session:this.session})
        t=stop
      }
    }
    this.last=now
    if(engaged)this.until=now+300000
  }
  pause(now){
    if(this.last!=null)this.tick(now)
    this.last=null
  }
  checkpoint(){
    this.writes=this.writes.catch(()=>{}).then(async()=>{
      for(const [day,item] of [...this.unsaved]){
        await this.save(item)
        if(this.unsaved.get(day)===item)this.unsaved.delete(day)
      }
    })
    return this.writes
  }
}

// One bounded list per edition, carried by the existing progress record.
export function mergeTrail(...sources){
  const out=[],seen=new Set()
  const add=x=>{
    const p=x?.position
    if(!p||!Number.isFinite(p.fraction)||p.fraction<0||p.fraction>1)return
    const isPage=Number.isSafeInteger(p.page)&&p.page>0
    if(!isPage&&(typeof p.cfi!=='string'||!p.cfi.startsWith('epubcfi(')||p.cfi.length>3500))return
    const key=isPage?p.page:p.cfi
    if(seen.has(key)||out.length>=20)return
    seen.add(key)
    const position=isPage?{page:p.page,fraction:p.fraction}:{cfi:p.cfi,fraction:p.fraction}
    const clean=v=>typeof v==='string'?v.trim().slice(0,48):''
    out.push({position,touched:Number.isSafeInteger(x.touched)?x.touched:0,device:clean(x.device),label:clean(x.label)})
  }
  for(const s of sources)add(s?.trail?.[0]||s)
  const previous=sources.flatMap(s=>Array.isArray(s?.trail)?s.trail.slice(1,20):[])
  previous.sort((a,b)=>b.touched-a.touched).forEach(add)
  return out
}
export function progressRecord(book,item){
  const current={position:item.position,touched:Date.now(),device:item.device,label:item.label}
  const lead=item.keepRemote&&book.position?book:current
  return {position:lead.position,touched:lead.touched,trail:mergeTrail(lead,lead===book?current:book)}
}

export function snapshots(essay,clips,byId){
  return essay.sources??essay.refs.map(id=>{
    const m=clips.get(id)
    if(!m)return
    return {id,book:m.book,title:(byId.get(m.book)?.title||'原書已移除').slice(0,240),
      label:(m.label||m.location||'').slice(0,160),quote:(m.quote||m.note||'').slice(0,1500)}
  }).filter(Boolean)
}
