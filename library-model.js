// All suggestions are local. File identities and anchors stay separate even
// after the user opts into a shared cover.
const clean=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]+/gu,'')
export function isbn(value){
  const s=String(value||'').normalize('NFKC').toUpperCase().replace(/^(?:URN:)?ISBN(?:-1[03])?:?\s*/,'').replace(/[-\s]/g,'')
  if(/^\d{9}[\dX]$/.test(s)&&[...s].reduce((a,c,i)=>a+(10-i)*(c==='X'?10:+c),0)%11===0){
    const base='978'+s.slice(0,9)
    return base+((10-[...base].reduce((a,c,i)=>a+(i%2?3:1)*c,0)%10)%10)
  }
  if(/^97[89]\d{10}$/.test(s)&&[...s].reduce((a,c,i)=>a+(i%2?3:1)*c,0)%10===0)return s
  return ''
}
export function extra(meta={}){
  return {publisher:String(meta.publisher||'').trim().slice(0,180),published:String(meta.published||'').slice(0,40),
    isbn:isbn(meta.isbn),description:String(meta.description||'').replace(/<[^>]+>/g,' ').trim().slice(0,3000)}
}
const issue=/(?:第\s*(\d{1,5})\s*[期集卷冊]|(?:vol(?:ume)?|no|issue|#)\.?\s*#?\s*(\d{1,5})\b|(\d{1,5})\s*期)/i
const month=/((?:19|20)\d{2})[.年/\s-]+(0?[1-9]|1[012])(?:月|\b)/
function number(b){
  const match=b.title.normalize('NFKC').match(issue)
  if(b.volume||match)return b.volume||Number(match.slice(1).find(Boolean))
  if(b.category==='雜誌'&&!ym(b)){
    const raw=b.title.normalize('NFKC').match(/(?:刊|雜誌|月報|週報|誌)\s*([1-9]\d{1,4})(?:號|号)?$/)
    if(raw&&!/^(?:19|20)\d\d$/.test(raw[1]))return Number(raw[1])
  }
  return 0
}
function ym(b){
  const match=b.title.normalize('NFKC').match(month)||b.published?.match(month)
  return match?Number(match[1])*12+Number(match[2])-1:0
}
export function duplicates(books){
  const seen=new Map(),groups=[]
  for(const b of books){
    const title=clean(b.title.replace(/[(（【\[]?(?:電子書版?|epub|mobi|pdf)[)）】\]]?(?:\s*)$/i,''))
    const author=clean(b.author)
    const keys=[isbn(b.isbn)&&'i'+isbn(b.isbn),title&&author&&'t'+title+'|'+author].filter(Boolean)
    const suffix='|'+number(b)+(b.category==='雜誌'?'|m'+ym(b):'')
    const candidates=new Set(keys.flatMap(key=>seen.get(key+suffix)||[]))
    for(const a of candidates){
      if(a.edition&&a.edition.id===b.edition?.id)continue
      groups.push({items:[a,b],why:isbn(b.isbn)&&isbn(b.isbn)===isbn(a.isbn)?'ISBN 相同':'書名與作者相同'})
    }
    for(const key of keys){
      if(!seen.has(key+suffix))seen.set(key+suffix,[])
      seen.get(key+suffix).push(b)
    }
  }
  return groups
}
export function collapse(books){
  const map=new Map()
  const score=b=>b.id===b.edition?.preferred?3:b.format===(b.category==='雜誌'?'pdf':'epub')?2:1
  for(const book of books){
    const key=book.edition?.id||book.id
    if(!map.has(key)||score(book)>score(map.get(key)))map.set(key,book)
  }
  return [...map.values()]
}
export function cabinet(books){
  const map=new Map()
  for(const b of collapse(books)){
    const magazine=b.category==='雜誌'
    if(!magazine&&!b.series)continue
    const title=b.title.normalize('NFKC')
    const stem=title.split(issue)[0].split(month)[0]
    const name=b.series||(number(b)?stem.replace(/\s*\d{1,5}[號号]?$/,''):stem).replace(/[\s:|／\-【(]+$/,'').trim()||'未指定刊名'
    const key=(magazine?'m':'s')+clean(name)
    if(!map.has(key))map.set(key,{magazine,name,items:[]})
    map.get(key).items.push({b,no:number(b),date:magazine?ym(b):0})
  }
  const dateText=n=>Math.floor(n/12)+'/'+String(n%12+1).padStart(2,'0')
  return [...map.values()].map(group=>{
    const {items,magazine}=group
    const byDate=magazine&&!items.some(x=>x.no)&&items.some(x=>x.date)
    const label=n=>byDate?dateText(n):String(n)
    for(const x of items){
      x.index=byDate?x.date:x.no
      x.label=[x.no?'第 '+x.no+(magazine?' 期':' 集'):'',x.date?dateText(x.date):''].filter(Boolean).join(' · ')||'未標號'
    }
    items.sort((a,b)=>a.index-b.index||a.date-b.date||a.b.title.localeCompare(b.b.title,'zh-TW',{numeric:true}))
    const numbers=[...new Set(items.map(x=>x.index).filter(Boolean))],gaps=[]
    for(let i=1;i<numbers.length;i++){
      const a=numbers[i-1]+1,z=numbers[i]-1
      if(a<=z)gaps.push(a===z?label(a):label(a)+'–'+label(z))
    }
    const latest=items.at(-1).label
    if(magazine)items.reverse()
    return {...group,latest,gaps,byDate}
  }).sort((a,b)=>a.name.localeCompare(b.name,'zh-TW',{numeric:true}))
}
export const presets=[
  ['reading','正在閱讀'],['idle','好久沒讀'],['new','最近入庫'],['quotes','值得回顧'],['stars','我的最愛'],['saved','離線可讀'],['almost','即將讀完']
]
export function matches(b,rule,data,cached,now=Date.now()){
  const active=!!b.position&&!data.finished[b.id],month=30*86400000
  switch(rule.type){
    case 'reading':return active
    case 'idle':return active&&now-Math.max(b.touched||0,data.last[b.id]||0)>=month
    case 'new':return b.created>=now-month
    case 'quotes':return data.stats?.[b.id]?.quotes>=10
    case 'stars':return b.rating>=4
    case 'saved':return cached.has(b.id)
    case 'almost':return active&&b.position.fraction>=.8
    default:return (!rule.category||rule.category===b.category)&&(!rule.format||rule.format===b.format)&&
      (b.rating||0)>=(rule.rating||0)&&(!rule.state||rule.state===(data.finished[b.id]?'done':active?'reading':'unread'))
  }
}
