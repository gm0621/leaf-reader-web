import { $,el,button,dialog,closeDialog,toast } from './common.js'

export const palette=[
  ['yellow','#f6bd29','重要觀念','黃'],['green','#48c38a','值得實踐','綠'],
  ['blue','#61adef','新知識','藍'],['pink','#f98cba','喜歡的金句','粉紅'],
  ['orange','#ff8a40','待研究','橘']
]
const storage='gimmy-colors:'+location.pathname
let names={}
try{names=JSON.parse(localStorage.getItem(storage))||{}}catch{}
export const colorName=id=>names[id]||palette.find(p=>p[0]===id)?.[2]||palette[0][2]
export const color=id=>palette.find(p=>p[0]===id)?.[1]||palette[0][1]
export const tagsOf=v=>Array.isArray(v)?v.filter(t=>typeof t==='string'&&t).slice(0,20):[]
export const parseTags=s=>[...new Set(s.split(/[\s,，、#＃]+/u).filter(Boolean))]
export function swatches(box,selected,choose){
  box.classList.add('swatches')
  box.replaceChildren()
  for(const [id,hex,,name] of palette){
    const b=button('',()=>choose(id))
    b.title=name+'色 · '+colorName(id)
    b.setAttribute('aria-label',b.title)
    b.setAttribute('aria-pressed',String(id===selected))
    b.dataset.color=id
    b.style.setProperty('--swatch',hex)
    box.append(b)
  }
}
export function decorate(item,quote,id,tags){
  const line=el('div',null,'markLabels')
  if(quote){
    const chip=el('span',colorName(id||'yellow'),'colorChip')
    chip.style.setProperty('--swatch',color(id))
    line.append(chip)
    item.style.setProperty('--swatch',color(id))
  }
  for(const tag of tagsOf(tags))line.append(el('span','#'+tag))
  if(line.childElementCount)item.append(line)
}
export function saveMarkdown(title,rows){
  const text=['# '+title,...rows.map(m=>[
    '## '+[m.title,m.label].filter(Boolean).join(' · '),
    [m.quote?colorName(m.color||'yellow'):'',...tagsOf(m.tags).map(t=>'#'+t)].filter(Boolean).join(' '),
    m.quote?'> '+m.quote.replaceAll('\n','\n> '):'',m.note
  ].filter(Boolean).join('\n\n'))].join('\n\n')
  const a=el('a')
  a.href=URL.createObjectURL(new Blob([text],{type:'text/markdown;charset=utf-8'}))
  a.download=title+'.md'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),5000)
}
function editNames(done){
  const box=el('div',null,'colorNames')
  for(const [id,hex,,label] of palette){
    const row=el('label',label+'色'),input=el('input')
    row.style.setProperty('--swatch',hex)
    input.value=colorName(id)
    input.maxLength=24
    input.name=id
    row.append(input)
    box.append(row)
  }
  dialog('自訂畫線名稱',el('p','這台裝置會使用以下名稱，畫線顏色和標籤隨書庫同步。'),box,
    button('恢復預設',()=>{for(const [id,,label] of palette)box.querySelector('[name='+id+']').value=label}),
    button('儲存',()=>{
      names=Object.fromEntries(Array.from(box.querySelectorAll('input'),i=>[i.name,i.value.trim()]))
      localStorage.setItem(storage,JSON.stringify(names))
      closeDialog()
      done()
    },'primary'))
}
let selected='',tag=''
export function clipTools(rows,update,results){
  const group=$('clipTools'),colors=el('select'),tags=el('select')
  colors.setAttribute('aria-label','畫線顏色')
  tags.setAttribute('aria-label','篩選標籤')
  const options=()=>{
    colors.replaceChildren(new Option('全部顏色',''),...palette.map(([id,,,label])=>new Option(label+' · '+colorName(id),id)))
    colors.value=selected
  }
  options()
  const all=[...new Set(rows.flatMap(m=>tagsOf(m.tags)))].sort((a,b)=>a.localeCompare(b,'zh-Hant'))
  if(!all.includes(tag))tag=''
  tags.append(new Option('全部標籤',''),...all.map(t=>new Option('#'+t,t)))
  tags.value=tag
  tags.hidden=!all.length
  colors.onchange=()=>{selected=colors.value;update()}
  tags.onchange=()=>{tag=tags.value;update()}
  const download=button('匯出 Markdown',()=>{
    const list=results()
    if(!list.length)return toast('沒有符合的摘錄')
    saveMarkdown('吉米書房－摘錄',list)
  },'softAction')
  download.title='匯出全部符合篩選的摘錄'
  group.replaceChildren(colors,tags,button('自訂顏色名稱',()=>editNames(()=>{options();update()}),'textAction'),download)
  return m=>(!selected||m.quote&&(m.color||'yellow')===selected)&&(!tag||tagsOf(m.tags).includes(tag))
}
