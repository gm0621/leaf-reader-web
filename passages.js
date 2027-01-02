import { $,api,web,openPDF,el,button,dialog,closeDialog } from './common.js'
import {highlightPDF} from './find.js'

export const sectionIndex=r=>r.pdf?r.page-1:r.view.lastLocation?.section?.current??0
export const sectionCount=r=>r.pdf?r.doc.numPages:r.view.book.sections.length
const wait=()=>new Promise(resolve=>setTimeout(resolve,0))

// Use detached documents only. Keep UTF-16 offsets for the reader's ranges.
function nodesOf(doc){
  const nodes=[],walker=doc.createTreeWalker(doc.body||doc.documentElement,4)
  for(let n=walker.nextNode();n;n=walker.nextNode())
    if(n.length&&!n.parentElement?.closest('style,script,rt,rp,noscript,template,[hidden]'))nodes.push(n)
  return nodes
}
function flatten(nodes){
  let previous,text=''
  const boundaries=[]
  for(const n of nodes){
    const block=n.parentElement.closest('p,h1,h2,h3,h4,li,div,blockquote,tr')
    if(block!==previous&&text)text+='\n'
    previous=block
    boundaries.push(text.length)
    text+=n.data
  }
  return {boundaries,text}
}
export async function sectionAt(r,i){
  if(r.pdf){
    const page=await r.doc.getPage(i+1)
    const text=(await page.getTextContent()).items.map(t=>t.str||'').join('')
    return {text,title:'第 '+(i+1)+' 頁',i}
  }
  const doc=await r.view.book.sections[i].createDocument()
  const {text}=flatten(nodesOf(doc))
  const title=doc.querySelector('h1,h2,h3,title')?.textContent?.trim().slice(0,80)||'第 '+(i+1)+' 節'
  return {text,title,i}
}
export async function locate(r,hit){
  if(hit.remote){
    const n=sectionCount(r),near=Math.max(0,Math.min(hit.i,n-1))
    let resolved
    const needle=hit.match.replace(/\s/g,'')
    // PDFium and the HTML parser do not share the reader's offset space.
    for(const i of [near,...(r.pdf?[]:[...Array(n).keys()].filter(k=>k!==near))]){
      const {text}=await sectionAt(r,i)
      const normalized=text.replace(/\s/g,'')
      let h=needle,at=normalized.indexOf(h)
      if(at<0&&h.length>=24){h=h.slice(0,24);at=normalized.indexOf(h)}
      if(at<0||!h.length)continue
      let a=0,k=0
      while(k<at&&a<text.length)if(!/\s/.test(text[a++]))k++
      while(/\s/.test(text[a]||''))a++
      let end=a
      while(k<at+h.length&&end<text.length)if(!/\s/.test(text[end++]))k++
      resolved={i,offset:a,match:text.slice(a,end)}
      break
    }
    if(!resolved)(await import('./common.js')).toast('此版本無法精確定位，已開啟來源頁或章節')
    hit=resolved||{i:near}
  }
  const {i,offset=0}=hit
  if(r.pdf){
    if(r.page!==i+1)await r.drawPDF(i+1)
    if(hit.match)highlightPDF(i+1,hit.match,offset)
    return
  }
  const view=r.view
  if(view.isFixedLayout)return view.goTo(i)
  const doc=await view.book.sections[i].createDocument()
  const nodes=nodesOf(doc),{boundaries}=flatten(nodes)
  const k=boundaries.findLastIndex(n=>n<=offset)
  if(k<0)return view.goTo(i)
  const range=doc.createRange(),a=nodes[k],pos=Math.min(offset-boundaries[k],a.length)
  range.setStart(a,pos)
  const end=offset+(hit.match?.length||0),j=boundaries.findLastIndex(n=>n<=end)
  range.setEnd(nodes[j],Math.min(end-boundaries[j],nodes[j].length))
  const cfi=view.getCFI(i,range)
  if(r.findMark)await view.deleteAnnotation(r.findMark)
  await view.goTo(cfi)
  if(hit.match){
    r.findMark={value:'foliate-search:'+cfi}
    await view.addAnnotation(r.findMark)
  }else r.findMark=null
}
export function pageStart(r){
  if(r.pdf)return 0
  const range=r.view.lastLocation?.range
  if(!range)return 0
  const doc=range.startContainer.ownerDocument,nodes=nodesOf(doc),k=nodes.indexOf(range.startContainer)
  return k<0?0:flatten(nodes).boundaries[k]+range.startOffset
}

// Built lazily on this device. No text is written into the shared index.
const cache=new Map()
let chars=0
export function clearText(){cache.clear();chars=0}
export async function collect(r,live,step=()=>{},only=null){
  const all=[],n=sectionCount(r)
  let missed=0
  for(let i=only??0;i<(only===null?n:only+1)&&live();i++){
    try{
      const part=await sectionAt(r,i)
      if(part.text.trim())all.push(part)
      else missed++
    }catch{missed++}
    if(i%5===0){step(i+1,n);await wait()}
  }
  return {all,missed}
}
export async function passages(b,live,step){
  if(cache.has(b))return cache.get(b)
  const raw=web?await api('/api/downloaded',{id:b.id}):await api('/api/books/'+b.id+'/file',{blob:true})
  if(!raw)throw Error('離線書檔已移除')
  const file=new File([raw],'book.'+b.format)
  const r=b.format==='pdf'?{doc:(await openPDF(file)).doc,pdf:true}:
    {view:{book:await (await import('./foliate/view.js')).makeBook(file)}}
  try{
    const result=await collect(r,live,step)
    const size=result.all.reduce((n,x)=>n+x.text.length,0)
    if(live()&&size<=4000000){
      while(cache.size>=24||chars+size>4000000){
        const key=cache.keys().next().value
        chars-=cache.get(key).size
        cache.delete(key)
      }
      chars+=size
      cache.set(b,{...result,size})
    }
    return result
  }finally{if(r.pdf)await r.doc.loadingTask.destroy();else r.view.book.destroy?.()}
}

export function fullSearch(books,open){
  const field=el('input'),form=el('form',null,'findBox'),list=el('div',null,'journeyList')
  field.type='search';field.placeholder='搜尋已下載書籍的內文';field.required=true;field.maxLength=100
  field.setAttribute('aria-label',field.placeholder)
  const go=el('button','搜尋','primary'),stop=button('停止',()=>{generation++;stop.hidden=true;status.textContent='已停止，保留目前結果'})
  stop.hidden=true
  form.append(field,go)
  const status=el('p','共 '+books.length+' 本可搜尋。第一次會逐本建立暫存索引，純圖片頁沒有可搜尋的文字。')
  status.setAttribute('role','status')
  let generation=0
  async function run(q){
    const token=++generation,live=()=>token===generation&&form.isConnected&&$('dialog').open
    let total=0,failed=0,skips=0,matched=0
    list.replaceChildren()
    stop.hidden=false
    const re=new RegExp(q.replace(/[.*+?^$()|[\]\\]/g,'\\$&'),'giu')
    for(const [idx,b] of books.entries()){
      if(!live())return
      const label=(idx+1)+' / '+books.length+'　'+b.title
      status.textContent=label
      try{
        const {all,missed}=await passages(b,live,(n,max)=>{if(live())status.textContent=label+' · '+n+' / '+max})
        if(!live())return
        skips+=missed
        const hits=[]
        let count=0
        for(const {i,text,title} of all)for(const found of text.matchAll(re)){
          count++
          if(hits.length<200){
            const offset=found.index
            hits.push({title,i,offset,match:found[0],pre:text.slice(Math.max(0,offset-28),offset),post:text.slice(offset+found[0].length,offset+34)})
          }
        }
        if(count){
          total+=count;matched++
          const group=el('details'),summary=el('summary',b.title+' · '+count+' 筆')
          group.append(summary)
          function more(){
            const part=hits.splice(0,12)
            for(const h of part){
              const row=button('',()=>{generation++;closeDialog();return open(b,null,false,h)},'findHit')
              const excerpt=el('span')
              excerpt.append(h.pre,el('mark',h.match),h.post)
              row.append(el('small',h.title),excerpt);group.append(row)
            }
            if(hits.length){const next=button('更多段落',()=>{next.remove();more()});group.append(next)}
          }
          group.ontoggle=()=>{if(group.open&&group.children.length===1)more()}
          if(matched===1)group.open=true
          if(count>200)summary.append('（顯示前 200 筆）')
          list.append(group)
        }
      }catch{failed++}
      await wait()
    }
    if(live()){
      stop.hidden=true
      status.textContent=matched+' 本 · '+total+' 筆'+(skips?' · '+skips+' 頁或章節無文字或讀取失敗':'')+(failed?' · '+failed+' 本無法讀取':'')
    }
  }
  go.disabled=!books.length
  form.onsubmit=e=>{e.preventDefault();if(field.value.trim())run(field.value.trim())}
  dialog('跨書全文搜尋',form,status,stop,list)
  $('dialog').addEventListener('close',()=>generation++,{once:true})
  if(books.length)field.focus()
  else status.textContent='請先在「我的書架」完成離線下載，或使用本機書庫。'
}
