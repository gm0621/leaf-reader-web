// No network or persisted text index. The same folding is used for both sides.
import dictionary from './zh-fold.js'
import { collapse } from './library-model.js'
const simple=new Map(dictionary.split('|').map(pair=>pair.split(' ')))
const compact=s=>String(s??'').normalize('NFKC').toLowerCase()
  .replace(/[\s\p{P}\p{Z}]+/gu,'').replace(/\p{Script=Han}/gu,c=>simple.get(c)||c)

const people=[
  ['巴菲特','巴斐特','巴飛特','Warren Buffett','Buffett','巴菲特沃倫','華倫巴菲特','華倫巴斐特'],
  ['摩根豪瑟','摩根豪泽','Morgan Housel','摩根豪塞爾'],
  ['詹姆斯克利爾','詹姆斯克里爾','James Clear'],
  ['丹尼爾康納曼','丹尼尔卡尼曼','Daniel Kahneman','丹尼爾康納門'],
  ['查理蒙格','查理芒格','Charlie Munger'],
  ['彼得杜拉克','彼得德魯克','Peter Drucker','Peter F Drucker'],
  ['村上春樹','Haruki Murakami'],['東野圭吾','Keigo Higashino'],
  ['阿嘉莎克莉絲蒂','阿加莎克里斯蒂','Agatha Christie'],
  ['史蒂芬金','斯蒂芬金','Stephen King'],['喬治歐威爾','喬治奧威爾','George Orwell'],
  ['伊隆馬斯克','埃隆馬斯克','Elon Musk'],['賈伯斯','喬布斯','Steve Jobs']
].map(group=>[...new Set(group.map(compact))])
const aliases=new Map(people.flatMap(group=>group.map(k=>[k,group])))
const records=new WeakMap()
export const invalidate=b=>records.delete(b)
function record(b){
  let r=records.get(b)
  if(r)return r
  const title=compact(b.title),author=compact(b.author),category=compact(b.category)
  const tags=(b.topics||[]).map(compact)
  const more=[b.series,b.format,b.publisher,b.isbn,b.reason,b.review,...tags].filter(Boolean).map(compact)
  r={title,author,category,tags,all:[title,author,category,...more].join('\n')}
  records.set(b,r)
  return r
}

let warming
export function prepare(books){
  // A new library supersedes any scheduled work on the old one.
  const token=warming={}
  let i=0
  const later=cb=>globalThis.requestIdleCallback?requestIdleCallback(cb,{timeout:400}):setTimeout(cb,12)
  const chunk=()=>{
    if(warming!==token)return
    const end=performance.now()+6
    while(i<books.length&&performance.now()<end)record(books[i++])
    if(i<books.length)later(chunk)
  }
  later(chunk)
}

// Match a single extra, missing, substituted or transposed character in a
// substring. Avoid an edit matrix for every book on every keystroke.
function near(s,q){
  if(s.length<q.length-1)return false
  for(let i=0;i<=s.length-q.length+1;i++){
    if(s[i]!==q[0]&&s[i]!==q[1]&&s[i+1]!==q[1])continue
    let j=0
    while(j<q.length&&s[i+j]===q[j])j++
    if(j===q.length)return true
    const rest=q.slice(j+1)
    if(s.startsWith(rest,i+j+1)||s.startsWith(rest,i+j)||s.startsWith(q.slice(j),i+j+1))return true
    if(j+1<q.length&&s[i+j]===q[j+1]&&s[i+j+1]===q[j]&&s.startsWith(q.slice(j+2),i+j+2))return true
  }
  return false
}
function term(raw){
  const q=compact(raw)
  if(!q)return
  if(/^[#＃]/.test(raw))return r=>r.tags.includes(q)?5:0
  if(q==='未读')return (r,b,d)=>!b.position&&!d.finished[b.id]?1:0
  if(['已读','读完','已读完'].includes(q))return (r,b,d)=>d.finished[b.id]?1:0
  if(['在读','阅读中','正在阅读'].includes(q))return (r,b,d)=>b.position&&!d.finished[b.id]?1:0
  if(/^[一二三四五1-5]星$/.test(q)){
    const stars=Number(q[0])||'一二三四五'.indexOf(q[0])+1
    return (r,b)=>b.rating===stars?1:0
  }
  const words=aliases.get(q)||[q==='心理学'?'心理':q]
  const fuzzy=q.length>=3&&q.length<=42&&!/\d/.test(q)&&(/[^\x00-\x7f]/.test(q)||q.length>=5)
  return r=>{
    if(r.title===q)return 10
    if(r.author===q||r.tags.includes(q)||r.category===q)return 8
    for(const w of words){
      if(r.title.includes(w)||r.author.includes(w))return 6
      if(r.all.includes(w))return 3
    }
    return fuzzy&&(near(r.title,q)||near(r.author,q))?-1:0
  }
}
export function search(books,query,data){
  const tests=query.trim().split(/[\s，,]+/).map(term).filter(Boolean)
  if(!tests.length)return {matches:books,approximate:false}
  const exact=[],nearby=[]
  for(const b of books){
    const r=record(b)
    let score=0,fuzzy=false,match=true
    for(const check of tests){
      const v=check(r,b,data)
      if(!v){match=false;break}
      if(v<0)fuzzy=true
      score+=v
    }
    if(match)(fuzzy?nearby:exact).push({b,score})
  }
  const result=exact.length?exact:nearby
  return {matches:result.sort((a,b)=>b.score-a.score).map(x=>x.b),approximate:!exact.length&&nearby.length>0}
}

function hash(s){
  let n=2166136261
  for(let i=0;i<s.length;i++)n=Math.imul(n^s.charCodeAt(i),16777619)
  n^=n>>>16;n=Math.imul(n,0x7feb352d);n^=n>>>15
  return (n>>>0)/4294967296
}
export function unreadBooks(books,data){
  const key=b=>b.edition?.id||b.id
  const seen=new Set(books.filter(b=>b.position||data.finished[b.id]).map(key))
  return collapse(books.filter(b=>!b.missing&&!seen.has(key(b))))
}
export function recommendations(books,unread,shelf,data,day){
  const interest=new Map(),authors=new Set(),topics=new Set()
  const signals=new Map()
  for(const b of books){
    const n=(shelf.has(b.id)?2:0)+(b.position?2:0)+(data.finished[b.id]?2:0)+(b.rating>=4?3:0)+(data.stats[b.id]?.quotes?1:0)
    if(!n)continue
    if(b.author&&b.author!=='作者未詳')authors.add(b.author)
    for(const t of b.topics||[])topics.add(t)
    interest.set(b.category,(interest.get(b.category)||0)+n)
    signals.set(b.id,n)
  }
  const candidates=unread.map(b=>{
    const related=(interest.get(b.category)||0)-(signals.get(b.id)||0)
    const also=authors.has(b.author)&&!signals.has(b.id)
    const tagged=b.topics?.find(t=>topics.has(t)&&!signals.has(b.id))
    const saved=shelf.has(b.id)
    const score=(also?2:0)+(saved?1.6:0)+(tagged?2:0)+Math.min(3,Math.log1p(related))+
      (b.rating>=4?1.5:0)+hash(day+'|'+b.id)*3
    const why=saved?'書架上還沒讀':also?'熟悉的作者':tagged?'同樣關注「'+tagged+'」':b.rating>=4?'你的高分收藏':
      related?'延伸閱讀 · '+b.category:'探索 · '+b.category
    return {b,score,why}
  })
  // Select at most five, favoring a spread of categories and authors.
  const result=[],used=new Set(),cats=new Set(),writers=new Set()
  for(let k=0;k<5;k++){
    let best,value=-Infinity
    for(const x of candidates){
      const b=x.b
      if(used.has(b.id))continue
      const weight=x.score-(cats.has(b.category)?2:0)-(writers.has(b.author)?3:0)
      if(weight>value){best=x;value=weight}
    }
    if(!best)break
    used.add(best.b.id);cats.add(best.b.category)
    if(best.b.author)writers.add(best.b.author)
    result.push(best)
  }
  return result
}

// Calendar rotation is stable offline. Round-robin across books before
// revisiting another highlight from the same book.
export function reviewQueue(clips,day){
  const piles=new Map()
  for(const m of clips){
    if(!(m.quote||m.note))continue
    if(!piles.has(m.book))piles.set(m.book,[])
    piles.get(m.book).push(m)
  }
  const rows=[]
  for(const pile of piles.values())pile.forEach((m,i)=>rows.push({m,i}))
  rows.sort((a,b)=>a.i-b.i||a.m.book.localeCompare(b.m.book)||a.m.id.localeCompare(b.m.id))
  if(!rows.length)return []
  const start=Math.floor(Date.parse(day+'T00:00:00Z')/86400000)%rows.length
  return rows.slice(start).concat(rows.slice(0,start)).map(x=>x.m)
}

function issueDate(b){
  const d=String(b.published||'').match(/(19\d\d|20\d\d)(?:[.年月/ -](\d{1,2}))?/)||
    b.title.match(/(19\d\d|20\d\d)[.年/ -](\d{1,2})/)
  return d?Number(d[1])*12+Number(d[2]||0):0
}
export function issueOrder(a,b){
  return issueDate(b)-issueDate(a)||(b.volume||0)-(a.volume||0)||b.created-a.created
}
