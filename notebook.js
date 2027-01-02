import {el,button,dialog,closeDialog,toast,put} from './common.js'
import {dayKey,snapshots} from './journal.js'
export {snapshots}

export async function saveNote(ctx,id,value){
  await put('/api/activity',{kind:'notebook',day:dayKey(),value,id})
  ctx.data.essays=[{...value,id,refs:value.sources.map(s=>s.id).filter(Boolean),at:Date.now()},...ctx.data.essays.filter(e=>e.id!==id)]
  ctx.repaint()
}
export function editNote(ctx,e={}){
  const marks=new Map(ctx.data.clips.map(m=>[m.id,m]))
  const sources=snapshots({refs:[],...e},marks,ctx.byId)
  const title=el('input'),body=el('textarea'),box=el('div',null,'journey')
  title.value=e.title||'';title.placeholder='筆記標題';title.maxLength=100
  body.value=e.body||'';body.rows=7;body.maxLength=30000;body.placeholder='寫下想法，使用 #標籤 連結主題'
  const save=button('儲存筆記',async()=>{
    if(!title.value.trim())return toast('請填寫標題')
    save.disabled=true
    try{
      await saveNote(ctx,e.id||crypto.randomUUID(),{title:title.value.trim(),body:body.value,sources})
      closeDialog();toast('已儲存獨立筆記')
    }finally{save.disabled=false}
  },'primary')
  title.readOnly=body.readOnly=save.disabled=ctx.offline
  box.append(title,body,el('small',ctx.offline?'目前離線，連線後可編輯。':'筆記獨立保存。移除原書後仍保留引用快照。'),save)
  for(const s of sources){
    const book=ctx.byId.get(s.book),mark=marks.get(s.id),linked=book&&(mark||Number.isInteger(s.i))
    const link=button([s.title,s.label,linked?'回原文':'快照'].filter(Boolean).join(' · '),()=>{
      closeDialog()
      return ctx.open(book,mark||null,false,mark?undefined:{...s,match:s.quote})
    },'trailStep')
    link.disabled=!linked
    box.append(link,el('blockquote',s.quote))
  }
  dialog(e.id?'編輯筆記':'新增獨立筆記',box)
}
export function notes(ctx){
  const list=el('div',null,'journeyList'),f=el('input')
  f.placeholder='搜尋筆記與原文';f.type='search'
  function draw(){
    list.replaceChildren()
    for(const e of [...ctx.data.essays].sort((a,b)=>b.at-a.at)){
      const preview=[e.title,e.body,...(e.sources||[]).map(s=>s.title+s.quote)].join(' ')
      if(preview.toLowerCase().includes(f.value.trim().toLowerCase()))
        list.append(button(e.title,()=>editNote(ctx,e),'trailStep'))
    }
    if(!list.childElementCount)list.append(el('p','目前沒有符合的筆記'))
  }
  f.oninput=draw;draw()
  dialog('獨立筆記',f,button('新增筆記',()=>editNote(ctx),'primary'),list)
}
