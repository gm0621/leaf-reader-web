import { color,colorName,swatches,decorate,parseTags,tagsOf } from './colors.js'
import { $, el, button, dialog, closeDialog, toast, api, put, path, safe } from './common.js'
import { Overlayer } from './foliate/overlayer.js'

const cap=n=>Math.min(1,Math.max(0,n))
const rnd=n=>Number(cap(n).toFixed(6))
export class Marks {
  constructor(reader,marks) {
    this.r=reader
    this.items=marks
    this.endpoint=path(reader.book)+'/marks'
    this.controller=new AbortController()
    this.selected=null
    $('selection').onpointerdown=e=>{ e.preventDefault(); this.pending=this.selected }
    $('mark').onclick=safe(()=>this.take(false))
    $('annotate').onclick=safe(()=>this.take(true))
    $('notes').onclick=safe(()=>this.list())
    $('bookmark').onclick=safe(()=>this.bookmark())
    swatches($('swatches'),'yellow',id=>this.take(false,id))
  }
  connect(view) {
    view.addEventListener('draw-annotation',({detail:{draw,annotation}})=>draw(Overlayer.highlight,{color:color(annotation.color)}))
    view.addEventListener('create-overlay',()=>queueMicrotask(()=>this.redraw()))
    view.addEventListener('show-annotation',e=>{
      const item=this.items.find(x=>x.quote && x.anchor.cfi===e.detail.value)
      if(item) this.edit(item)
    })
    view.addEventListener('load',({detail:{doc,index}})=>this.watch(doc,index))
  }
  watch(doc,index) {
    doc.addEventListener('selectionchange',()=>this.readSelection(doc,index),{signal:this.controller.signal})
  }
  readSelection(doc,index) {
    if ($('dialog').open) return
    const sel=doc.getSelection()
    if (!sel?.rangeCount || sel.isCollapsed || !sel.toString().trim()) {
      if (this.selected?.doc===doc) this.clear(false)
      return
    }
    const range=sel.getRangeAt(0).cloneRange()
    let anchor
    if(this.r.pdf) {
      const page=range.startContainer.parentElement?.closest('.textLayer')
      if (!page?.contains(range.commonAncestorContainer)){
        this.clear(false)
        return
      }
      const number=Number(page.parentElement.dataset.page)
      const box=page.getBoundingClientRect()
      const rects=[...range.getClientRects()].filter(r=>r.width>0&&r.height>0).map(r=>[
        rnd((r.x-box.x)/box.width),rnd((r.y-box.y)/box.height),rnd(r.width/box.width),rnd(r.height/box.height)])
      if (!rects.length) return
      anchor={page:number,rects,label:'第 '+number+' 頁'}
    } else {
      // A browser's "select paragraph" can end at element offsets. Use text offsets for EPUB CFI.
      if (range.startContainer.nodeType===1 || range.endContainer.nodeType===1) {
        const it=doc.createTreeWalker(range.commonAncestorContainer,4)
        let first,last,n
        while((n=it.nextNode())) if(n.length && range.intersectsNode(n)) { first??=n;last=n }
        if(first && range.startContainer.nodeType===1) range.setStart(first,0)
        if(last && range.endContainer.nodeType===1) range.setEnd(last,last.length)
      }
      anchor={cfi:this.r.view.getCFI(index,range),label:this.r.label}
    }
    this.selected={anchor,quote:sel.toString().trim(),doc}
    $('selection').hidden=false
  }
  clear(unselect=true) {
    if(unselect) this.selected?.doc.getSelection()?.removeAllRanges()
    this.selected=null
    this.pending=null
    $('selection').hidden=true
  }
  async take(edit,id='yellow') {
    const data=this.pending||this.selected
    if(!data) return
    if(data.quote.length>5000) return toast('單次摘錄請選取 5000 字以內')
    this.clear()
    this.r.textMode?.(false)
    const a=data.anchor
    const old=this.items.find(m=>m.quote===data.quote && (a.cfi?a.cfi===m.anchor.cfi:
      a.page===m.anchor.page&&JSON.stringify(a.rects)===JSON.stringify(m.anchor.rects)))
    a.color=id
    const item=old || {id:crypto.randomUUID(),revision:0,anchor:data.anchor,quote:data.quote,note:''}
    if(edit || old) return this.edit(item)
    try { await this.save(item);toast('已畫線，原文收進「重點與筆記」') }
    catch(e) {this.edit(item,e.message)}
  }
  anchor(){
    return {label:this.r.label,...(this.r.pdf?{page:this.r.page,rects:[]}:{cfi:this.r.position.cfi})}
  }
  here(){
    return this.items.find(m=>m.anchor.kind==='bookmark'&&
      (this.r.pdf?m.anchor.page===this.r.page:m.anchor.cfi===this.r.position?.cfi))
  }
  indicate(){
    const b=$('bookmark')
    const saved=!!this.here()
    b.setAttribute('aria-pressed',String(saved))
    b.title=saved?'編輯這裡的書籤':'加入書籤'
    b.setAttribute('aria-label',b.title)
  }
  async bookmark(){
    const old=this.here()
    if(old)return this.edit(old)
    const b=$('bookmark')
    b.disabled=true
    const anchor={...this.anchor(),kind:'bookmark'}
    try{
      await this.save({id:crypto.randomUUID(),revision:0,anchor,note:anchor.label,quote:''})
      toast('已加入書籤，可在「重點與筆記」中更名')
    }finally{b.disabled=false}
  }
  async save(item) {
    const saved=await put(this.endpoint,item)
    this.items=[saved,...this.items.filter(x=>x.id!==item.id)]
    this.redraw()
  }
  redraw() {
    if(this.controller.signal.aborted) return
    this.indicate()
    if(this.r.pdf) {
      for(const layer of $('stage').querySelectorAll('.ink')){
        layer.replaceChildren()
        for(const m of this.items.filter(m=>m.anchor.page===Number(layer.parentElement.dataset.page))) {
          for(const [x,y,w,h] of m.anchor.rects) {
            const rect=el('i')
            rect.dataset.mark=m.id
            rect.style.setProperty('--swatch',color(m.anchor.color))
            Object.assign(rect.style,{left:x*100+'%',top:y*100+'%',width:w*100+'%',height:h*100+'%'})
            layer.append(rect)
          }
        }
      }
    } else for (const m of this.items) {
      if(m.quote) this.r.view.addAnnotation({value:m.anchor.cfi,color:m.anchor.color}).catch(e=>console.warn(e.message))
    }
  }
  edit(item,message='') {
    const bookmark=item.anchor.kind==='bookmark'
    const area=el(bookmark?'input':'textarea'),err=el('p',message,'danger')
    const tag=el('input'),colors=el('div'),desc=el('small')
    let chosen=item.anchor.color||'yellow'
    const choose=id=>{
      chosen=id
      swatches(colors,chosen,choose)
      desc.textContent=colorName(chosen)
    }
    if(item.quote)choose(chosen)
    tag.placeholder='#標籤，以空格或逗號分開'
    tag.setAttribute('aria-label','摘錄標籤')
    tag.value=tagsOf(item.anchor.tags).map(t=>'#'+t).join(' ')
    tag.maxLength=800
    area.setAttribute('aria-label',bookmark?'書籤名稱':'筆記內容')
    area.placeholder=bookmark?'書籤名稱':'寫下你的想法…'
    area.maxLength=bookmark?160:5000
    area.value=item.note
    area.rows=5
    const controls=el('div',null,'actions')
    const save=button('儲存',async()=>{
      save.disabled=true
      try {
        const tags=parseTags(tag.value)
        if(tags.length>20||tags.some(t=>t.length>32))throw Error('最多 20 個標籤，每個限 32 字')
        if(!area.value.trim()&&!item.quote)throw Error(bookmark?'請輸入書籤名稱':'請輸入筆記')
        const anchor={...item.anchor,...(item.quote?{color:chosen}:{}),...(bookmark?{}:{tags})}
        await this.save({...item,anchor,note:area.value.trim()})
        closeDialog()
        toast('已儲存到這本書')
      } catch(e) { err.textContent=e.message }
      finally { save.disabled=false }
    },'primary')
    controls.append(save)
    if(item.revision) controls.append(button('刪除',()=>{
      dialog(bookmark?'刪除這個書籤？':'刪除這則重點和筆記？',el('p','所有裝置上的這則記錄都會移除。'),
        button('取消',()=>this.edit(item)),button('確定刪除',async()=>{
          await api(this.endpoint,{method:'DELETE',body:JSON.stringify({id:item.id,revision:item.revision})})
          this.items=this.items.filter(m=>m.id!==item.id)
          if(item.quote && this.r.view) await this.r.view.deleteAnnotation({value:item.anchor.cfi})
          this.redraw()
          await this.list()
        },'danger'))
    },'danger'))
    dialog(bookmark?'編輯書籤':item.anchor.label||'閱讀筆記',
      ...(item.quote?[el('blockquote',item.quote),colors,desc]:[]),area,...(bookmark?[]:[tag]),err,controls)
    area.focus()
  }
  async list() {
    const latest=await api(this.endpoint)
    if (this.controller.signal.aborted) return
    if (this.r.view) for (const old of this.items)
      if(old.quote && !latest.some(m=>m.id===old.id)) await this.r.view.deleteAnnotation({value:old.anchor.cfi})
    this.items=latest
    this.redraw()
    const add=button('＋ 本頁筆記',()=>{
      const anchor=this.r.pdf?{page:this.r.page,rects:[]}:{cfi:this.r.position.cfi}
      anchor.label=this.r.label
      this.edit({id:crypto.randomUUID(),revision:0,anchor,note:'',quote:''})
    },'primary')
    const actions=el('div',null,'actions')
    actions.append(add)
    if(this.r.finish)actions.append(this.r.finish())
    if(this.items.length) actions.append(button('匯出 Markdown',()=>this.export()))
    const ordered=[...this.items].sort((a,b)=>Number(b.anchor.kind==='bookmark')-Number(a.anchor.kind==='bookmark'))
    const nodes=ordered.map(item=>{
      const group=el('section',null,'note')
      if(item.anchor.kind==='bookmark')group.classList.add('bookmarkRow')
      group.append(el('small',(item.anchor.kind==='bookmark'?'書籤 · ':'')+item.anchor.label))
      decorate(group,item.quote,item.anchor.color,item.anchor.tags)
      if(item.quote) group.append(el('blockquote',item.quote))
      if(item.note) group.append(el('p',item.note))
      group.append(button('回到原文',async()=>{
        closeDialog()
        if (this.r.pdf) {
          await this.r.drawPDF(item.anchor.page)
          $('stage').querySelector('.ink [data-mark="'+item.id+'"]')?.scrollIntoView({block:'center',inline:'center'})
        } else await this.r.view.goTo(item.anchor.cfi)
      }),button('編輯',()=>this.edit(item)))
      return group
    })
    if(!nodes.length) nodes.push(el('p','選取文字後按「畫線摘錄」，就會自動保留原文。也能直接為這一頁寫筆記。'))
    dialog('重點與筆記 · '+this.items.length,actions,...nodes)
  }
  export() {
    const book=this.r.book
    const text=['# '+book.title,book.author,...this.items.slice().reverse().map(m=>[
      '## '+(m.anchor.kind==='bookmark'?'書籤 · ':'')+m.anchor.label,
      [m.quote?colorName(m.anchor.color||'yellow'):'',...tagsOf(m.anchor.tags).map(t=>'#'+t)].filter(Boolean).join(' '),m.quote?'> '+m.quote.replaceAll('\n','\n> '):'',m.note,
      m.anchor.cfi?'位置　`'+m.anchor.cfi+'`':''
    ].filter(Boolean).join('\n\n'))].join('\n\n')
    const a=el('a')
    a.href=URL.createObjectURL(new Blob([text],{type:'text/markdown;charset=utf-8'}))
    a.download=book.title.replace(/[\\/:*?"<>|]/g,'_')+'－重點與筆記.md'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),5000)
  }
  destroy() { this.controller.abort();this.clear() }
}
