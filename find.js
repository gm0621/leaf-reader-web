import { $,el,button,dialog,closeDialog } from './common.js'

// Search one chapter/page at a time. No text is sent to Drive or persisted.
export function findText(r){
  const form=el('form',null,'findBox'),q=el('input'),status=el('p'),list=el('div',null,'findResults')
  Object.assign(q,{type:'search',placeholder:'輸入書中的字詞',value:r.query||'',maxLength:160,required:true})
  q.setAttribute('aria-label','搜尋關鍵字')
  status.setAttribute('role','status')
  const go=el('button','搜尋','primary')
  go.type='submit'
  form.append(q,go)
  let generation=0
  const live=token=>token===generation&&!r.events.signal.aborted&&$('dialog').open&&form.isConnected
  $('dialog').addEventListener('close',()=>{generation++},{once:true})
  async function run(query){
    r.query=query
    const token=++generation,results=[]
    let shown=0,errors=0,textPages=0
    list.replaceChildren()
    status.textContent='正在搜尋…'
    const more=button('更多結果',()=>{shown+=40;draw()})
    const draw=()=>{
      list.replaceChildren()
      for(const hit of results.slice(0,shown+40)){
        const b=button('',async()=>{
          closeDialog()
          if(r.pdf){
            await r.drawPDF(hit.page)
            highlightPDF(hit.page,query,hit.offset)
          }else{
            await r.turning
            if(r.findMark)await r.view.deleteAnnotation(r.findMark)
            await r.view.goTo(hit.cfi)
            if(!r.view.isFixedLayout){
              r.findMark={value:'foliate-search:'+hit.cfi}
              await r.view.addAnnotation(r.findMark)
            }
          }
        },'findHit')
        const body=el('span')
        body.append(hit.pre,el('mark',hit.match),hit.post)
        b.append(el('small',hit.title),body)
        list.append(b)
      }
      if(results.length>shown+40)list.append(more)
    }
    const total=r.pdf?r.doc.numPages:r.view.book.sections.length
    let matcher
    if(!r.pdf){
      const [{searchMatcher},{textWalker}]=await Promise.all([import('./foliate/search.js'),import('./foliate/text-walker.js')])
      matcher=searchMatcher(textWalker,{matchDiacritics:true})
    }
    for(let i=0;i<total&&live(token);i++){
      try{
        if(r.pdf){
          const page=await r.doc.getPage(i+1)
          const text=(await page.getTextContent()).items.map(t=>t.str||'').join('')
          if(text.trim())textPages++
          const re=pattern(query)
          for(const found of text.matchAll(re)){
            const at=found.index,end=at+found[0].length
            results.push({page:i+1,title:'第 '+(i+1)+' 頁',offset:at,
              pre:text.slice(Math.max(0,at-36),at),match:found[0],post:text.slice(end,end+36)})
          }
        }else{
          const section=r.view.book.sections[i]
          if(!section.createDocument)continue
          const doc=await section.createDocument()
          const title=doc.querySelector('h1,h2,h3,title')?.textContent?.trim().slice(0,85)||'第 '+(i+1)+' 節'
          for(const {range,excerpt} of matcher(doc,query))
            results.push({title,cfi:r.view.getCFI(i,range),...excerpt})
        }
      }catch{errors++}
      if(!live(token))return
      if(i%6===0||i===total-1){
        status.textContent='搜尋 '+(i+1)+' / '+total+' · '+results.length+' 筆'
        if(results.length&&list.childElementCount<41)draw()
        await new Promise(resolve=>setTimeout(resolve,0))
      }
    }
    if(!live(token))return
    draw()
    status.textContent=(results.length?'找到 '+results.length+' 筆':'沒有找到符合的文字')+
      (r.pdf&&textPages<total-errors?' · '+(total-errors-textPages)+' 頁沒有文字層':'')+
      (errors?' · '+errors+' 個區段無法讀取':'')
  }
  function search(){
    if(!q.value.trim())return
    run(q.value.trim()).catch(()=>{status.textContent='搜尋未完成，請再試一次'})
  }
  form.onsubmit=e=>{e.preventDefault();search()}
  dialog('書內搜尋',form,status,list)
  q.focus()
  q.select()
  if(q.value)search()
}
function pattern(query){
  const escaped=Array.from(query,c=>'\\^$.*+?()[]{}|'.includes(c)?'\\'+c:c).join('')
  return new RegExp(escaped,'giu')
}
export function highlightPDF(page,query,offset){
  for(const mark of $('stage').querySelectorAll('.findSpot'))mark.remove()
  const paper=$('stage').querySelector('[data-page="'+page+'"]')
  if(!paper)return
  const spans=Array.from(paper.querySelectorAll('.textLayer span')).filter(s=>s.firstChild?.nodeType===3)
  const text=spans.map(s=>s.textContent).join('')
  const matches=Array.from(text.matchAll(pattern(query)))
  const found=matches.find(m=>m.index===offset)||matches[0]
  if(!found)return
  let n=0
  const bounds=paper.getBoundingClientRect()
  for(const s of spans){
    const start=Math.max(0,found.index-n),end=Math.min(s.textContent.length,found.index+found[0].length-n)
    n+=s.textContent.length
    if(start>=end)continue
    const range=document.createRange()
    range.setStart(s.firstChild,start)
    range.setEnd(s.firstChild,end)
    const box=range.getBoundingClientRect(),hit=el('div',null,'findSpot')
    Object.assign(hit.style,{left:box.x-bounds.x+'px',top:box.y-bounds.y+'px',width:box.width+'px',height:box.height+'px'})
    paper.append(hit)
  }
  paper.querySelector('.findSpot')?.scrollIntoView({block:'center',inline:'center'})
}
