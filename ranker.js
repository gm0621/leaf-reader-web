// Local extractive assistant. Graph ranking on section sentences, BM25-style
// retrieval for questions. Inputs remain inside the browser worker.
import dictionary from './zh-fold.js'
const simple=new Map(dictionary.split('|').map(p=>p.split(' ')))
const fold=s=>s.normalize('NFKC').toLowerCase().replace(/\p{Script=Han}/gu,x=>simple.get(x)||x)
const skip=new Set('是 的 和 但 在 还是 如何 什么 说明 书中 一些 一个 为什么 因为 所以 以及 可能 已经 自己 这样 这本 我们 没有 这个 时候 the in with is it to that a was this and what who of on for how why does are there'.split(' '))
function tokens(s){
  const result=[]
  for(const [word] of fold(s).matchAll(/[\p{Script=Han}]+|[\p{L}\d]+/gu)){
    if(/^\p{Script=Han}/u.test(word)&&word.length>1){
      for(let k=1;k<word.length;k++)result.push(word.slice(k-1,k+1))
    }else result.push(word)
  }
  return result.filter(w=>!skip.has(w))
}
function* sentences(parts){
  for(const {text,i,title} of parts){
    const re=/[^\n。！？!?]{1,220}(?:[。！？!?]+[」』”"]*|$)?/gu
    for(const m of text.matchAll(re)){
      const match=m[0].trim()
      if(match.length<3)continue
      yield {match,i,title,offset:m.index+m[0].indexOf(match)}
    }
  }
}
function similarity(a,b){
  let n=0
  for(const t of a)if(b.has(t))n++
  return n/Math.max(1,Math.sqrt(a.size*b.size))
}
function top(rows,count,spread=false){
  const list=[]
  for(let i=0;i<count;i++){
    let best,score=-1
    for(const r of rows){
      const redundancy=Math.max(0,...list.map(x=>similarity(x.words,r.words)))
      if(redundancy>.78||list.includes(r))continue
      const weight=r.score*(1-redundancy*.7)*(spread&&list.some(t=>t.hit.i===r.hit.i)?.35:1)
      if(weight>score){best=r;score=weight}
    }
    if(!best)break
    list.push(best)
  }
  return list.map(x=>x.hit)
}
function representative(parts,points){
  const candidates=[]
  for(const hit of sentences(parts)){
    if(hit.match.length>=7)candidates.push(hit)
  }
  if(!candidates.length)return [...sentences(parts)].slice(0,3)
  // Bound graph memory even for single-chapter novels.
  const sample=candidates.length>420?Array.from({length:420},(_,k)=>candidates[Math.floor(k*candidates.length/420)]):candidates
  const rows=sample.map(hit=>({hit,words:new Set(tokens(hit.match)),edges:[],mass:0,score:1}))
  for(let i=0;i<rows.length;i++)for(let j=0;j<i;j++){
    const a=rows[i],b=rows[j],w=similarity(a.words,b.words)
    if(w>0){
      a.edges.push([b,w]);a.mass+=w
      b.edges.push([a,w]);b.mass+=w
    }
  }
  for(let round=0;round<14;round++){
    const updates=rows.map(x=>.15+.85*x.edges.reduce((s,[peer,w])=>s+peer.score*w/peer.mass,0))
    rows.forEach((x,i)=>x.score=updates[i])
  }
  for(const x of rows){
    const sentence=fold(x.hit.match)
    if(points&&/关键|认为|所以|因此|重点|首先|应该|重要|结论|建议|需要|原因|must|therefore/.test(sentence))x.score*=2
    if(!points&&x.hit.offset<180)x.score*=1.15
  }
  const best=top(rows,points?5:3)
  return points?best:best.sort((a,b)=>a.offset-b.offset)
}
function answer(parts,query){
  const phrase=fold(query).replace(/為什麼|为什么|如何|哪里|什么|是谁|请问|书中|这本书|怎样|为何|哪些|提到|作者|[？?！，。]/gu,' ').trim()
  const words=new Set(tokens(phrase||query))
  if(!words.size)return []
  const counts=new Map(),rows=[]
  let n=0
  for(const hit of sentences(parts)){
    const sample=fold(hit.match)
    if(![...words].some(w=>sample.includes(w))){n++;continue}
    const bag=tokens(sample),tf=new Map()
    for(const w of bag)if(words.has(w))tf.set(w,(tf.get(w)||0)+1)
    for(const w of tf.keys())counts.set(w,(counts.get(w)||0)+1)
    n++
    if(tf.size>=Math.max(1,Math.ceil(words.size*.24))||phrase&&sample.includes(phrase)){
      rows.push({hit,tf,len:bag.length,exact:phrase&&sample.includes(phrase)})
    }
  }
  for(const r of rows){
    r.score=r.exact?4:0
    for(const [w,f] of r.tf){
      const df=counts.get(w)
      r.score+=Math.log(1+(n-df+.5)/(df+.5))*f*2.2/(f+1.2*(.25+.75*r.len/45))
    }
  }
  const short=rows.sort((a,b)=>b.score-a.score).slice(0,60)
  for(const r of short)r.words=new Set(tokens(r.hit.match))
  return top(short,5,true)
}
export function rank({parts,mode,query}){
  return mode==='ask'?answer(parts,query):representative(parts,mode==='points')
}
if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope)
  self.onmessage=e=>self.postMessage(rank(e.data))
