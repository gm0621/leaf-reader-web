import { $,el,button,dialog,closeDialog,api,percent,toast } from './common.js'
import { categories } from './classify.js'
import { thumb } from './import.js'
import { presets,matches,cabinet,duplicates,collapse } from './library-model.js'

const send=(item,options)=>api('/api/organizer',{method:'PUT',body:JSON.stringify(item),...options})
const note=s=>el('p',s),title=s=>el('h3',s)
const soft=(s,fn)=>button(s,fn,'softAction')
function box(...nodes){
  const out=el('div',null,'study centerInfo')
  out.append(...nodes)
  return out
}
function actions(...nodes){
  const out=el('div',null,'actions')
  out.append(...nodes)
  return out
}
function show(name,...nodes){
  dialog(name,box(...nodes))
  $('dialog').scrollTop=0
}
function row(name,hint,fn){
  const b=button('',fn,'studyRow')
  const desc=el('span')
  desc.append(el('b',name),el('small',hint))
  b.append(desc,el('span','›'))
  return b
}
function field(label,control){
  const node=el('label',label)
  control.setAttribute('aria-label',label)
  node.append(control)
  return node
}
function select(options,value){
  const input=el('select')
  for(const [k,v] of options)input.add(new Option(v,k,false,k===value))
  return input
}
function input(value,length=180,multi=false){
  const control=el(multi?'textarea':'input')
  control.value=value||''
  control.maxLength=length
  return control
}
function action(label,fn,cls='primary'){
  return button(label,async()=>{
    const d=$('dialog'),notice=note('處理中…'),prevent=e=>e.preventDefault()
    notice.setAttribute('role','status')
    $('content').prepend(notice)
    d.scrollTop=0
    d.addEventListener('cancel',prevent)
    d.inert=true
    try{await fn(notice);notice.remove()}
    catch(e){
      notice.textContent=e.message
      notice.className='danger'
      if(!d.open)toast(e.message)
    }finally{d.inert=false;d.removeEventListener('cancel',prevent)}
  },cls)
}
const summary=b=>[b.author,b.format.toUpperCase(),b.volume?'第 '+b.volume+' 集':'',b.position?percent(b.position.fraction):'未讀'].filter(Boolean).join(' · ')
const gapText=g=>g.gaps.length?'可能缺'+(g.byDate?'月份':g.magazine?'期':'集')+' '+g.gaps.join('、'):''
const size=n=>n>=1048576?(n/1048576).toFixed(1)+' MB':Math.ceil(n/1024)+' KB'
export function createStudy(ctx){
  const state=ctx.state
  const online=()=>!state().offline
  const lookup=id=>state().books.find(b=>b.id===id)
  const family=b=>b.edition?state().books.filter(x=>x.edition?.id===b.edition.id):[b]
  async function save(body,options){
    if(!ctx.available())throw Error('請先等候書庫更新完成')
    const result=await send(body,options)
    closeDialog()
    await ctx.refresh()
    return result
  }
  function results(name,books,back){
    const panel=box()
    let n=0
    const more=soft('顯示更多',addPage)
    function addPage(){
      for(const b of books.slice(n,n+40))panel.append(row(b.title,summary(b),()=>details(b,()=>results(name,books,back))))
      n+=40
      more.hidden=n>=books.length
    }
    addPage()
    show(name,actions(soft('返回',back),el('small',books.length+' 本')),panel,more)
  }
  function details(b,back){
    const {data,groups,cached,local}=state()
    const versions=family(b),stats=data.stats?.[b.id]||{}
    const intro=box()
    const meta=box(el('b',b.author||'作者未詳'),el('small',[b.category,b.format.toUpperCase(),size(b.bytes)].join(' · ')),
      el('small',[b.series,b.volume?'第 '+b.volume+' 集':'',b.publisher,b.published,b.isbn?'ISBN '+b.isbn:''].filter(Boolean).join(' · ')),
      el('small',local?'本機書庫':cached.has(b.id)?'已下載，可離線閱讀':'尚未下載至本機'))
    intro.className='studyIntro'
    intro.append(ctx.cover(b),meta)
    const lists=groups.filter(g=>g.books.includes(b.id)).map(g=>g.name)
    const minutes=Math.floor((stats.ms||0)/60000)
    const duration=stats.ms&&!minutes?'不到 1 分鐘':minutes+' 分鐘'
    const reading=data.finished[b.id]?'已讀完':b.position?'進度 '+percent(b.position.fraction):'未讀'
    const text=[intro,el('strong',reading+' · '+duration),
      el('small','畫線 '+(stats.quotes||0)+'　筆記 '+(stats.notes||0)+'　書籤 '+(stats.bookmarks||0)),
      el('small',lists.length?'收錄於 '+lists.join('、'):'尚未加入書架或清單')]
    const buttons=[button(b.position?'接續閱讀':'開始閱讀',()=>{closeDialog();return ctx.open(b)},'primary')]
    if(online())buttons.push(soft('編輯書目與評分',()=>edit(b)),soft('分類與套書',()=>ctx.manage(b)))
    if(!local)text.push(el('small','來源 · '+(b.drive&&b.nas?'Google Drive ＋ NAS':b.nas?'NAS':'Google Drive')+(b.missing?'（NAS 未找到原書）':'')))
    if(online()&&!local&&b.drive)buttons.push(soft('分享借閱',async()=>{const {lend}=await import('./loans.js');lend(b)}))
    if(back)buttons.push(soft('返回',back))
    text.push(actions(...buttons))
    if(b.rating||b.review)text.push(title('我的心得 '+('★'.repeat(b.rating||0))),note(b.review||''))
    if(b.description)text.push(title('內容簡介'),note(b.description))
    if(b.edition){
      const chosen=collapse(versions)[0]
      text.push(title('各版本 · 進度與筆記分開保存'))
      for(const x of versions)text.push(row((chosen===x?'預設 · ':'')+x.title,summary(x)+(x.nas?x.drive?' · Drive ＋ NAS':' · NAS':local?'':' · Drive'),()=>details(x)))
      if(online()){
        const preferred=chooseVersion(versions,b.edition.preferred)
        text.push(field('預設開啟版本',preferred),actions(
          action('儲存偏好',()=>save({op:'prefer',id:b.id,preferred:preferred.value})),
          action('分開顯示',()=>save({op:'ungroup',id:b.id}),'softAction')))
      }
    }
    if(online())text.push(soft('重新讀取書目與封面',()=>repair([b],true)))
    show(b.title,...text)
  }
  const chooseVersion=(books,v)=>select([['','自動 · 優先 EPUB，雜誌優先 PDF'],...books.map(b=>[b.id,b.format.toUpperCase()+' · '+b.title+' · '+size(b.bytes)])],v)
  function merge(selected){
    const books=[...new Set(selected.flatMap(family))]
    const preferred=chooseVersion(books,'')
    show('合併版本',note('確認是同一部作品嗎？會先備份，再將這些版本顯示為一張書卡。各版本的原書、筆記、閱讀進度和清單歸屬都會保留，可在書籍資訊分開顯示。'),
      ...books.map(b=>note(b.title+' · '+summary(b)+' · '+size(b.bytes))),
      field('預設開啟版本',preferred),actions(soft('取消',closeDialog),
        action('確認合併',()=>save({op:'group',ids:books.map(b=>b.id),preferred:preferred.value}))))
  }
  function edit(b){
    const fields=[],profile={}
    for(const [key,label,n] of [['title','書名'],['author','作者'],['publisher','出版社'],['published','出版日期',40],['isbn','ISBN'],['description','內容簡介',3000],['rating','我的評分'],['review','我的心得',5000]]){
      const c=key==='rating'?select([[0,'未評分'],...[1,2,3,4,5].map(n=>[n,'★'.repeat(n)])],b.rating||0):input(b[key],n,n>200)
      profile[key]=c
      fields.push(field(label,c))
    }
    const cover=el('input')
    cover.type='file'
    cover.accept='image/png,image/jpeg,image/webp'
    show('編輯書目與評分',...fields,field('更換封面（選填）',cover),actions(soft('取消',()=>details(b)),action('儲存書目',async()=>{
      const values=Object.fromEntries(Object.entries(profile).map(([key,n])=>[key,n.value]))
      values.rating=Number(values.rating)
      const file=cover.files[0]
      const pic=file&&await thumb(file)
      if(file&&!pic)throw Error('請使用 15 MB 以內的圖片')
      await save({op:'profile',id:b.id,revision:b.profileRevision,profile:values},{cover:pic})
      if(lookup(b.id))details(lookup(b.id))
    })))
  }
  function smart(){
    const {books,data,cached,local}=state()
    const lines=[]
    for(const rule of [...presets.map(([type,name])=>({type,name})),...(data.smart||[])]){
      const found=collapse(books.filter(b=>matches(b,rule,data,local?{has:()=>true}:cached)))
      const r=row(rule.name,found.length+' 本',()=>results(rule.name,found,smart))
      if(rule.id&&online())lines.push(actions(r,soft('編輯',()=>editRule(rule))))
      else lines.push(r)
    }
    show('智慧書單',note('依目前書庫自動更新。好久沒讀與最近入庫以 30 天為準，值得回顧需 10 筆畫線，最愛為 4 星以上，即將讀完從 80% 起算。'),
      ...(online()?[soft('新增智慧書單',()=>editRule({}))]:[]),...lines)
  }
  function editRule(rule){
    const name=input(rule.name,40)
    const category=select([['','全部分類'],...categories.map(x=>[x,x])],rule.category)
    const format=select([['','全部格式'],...['EPUB','PDF','MOBI'].map(x=>[x.toLowerCase(),x])],rule.format)
    const status=select([['','不限'],['unread','未讀'],['reading','正在閱讀'],['done','已讀完']],rule.state)
    const stars=select([[0,'不限'],...[1,2,3,4,5].map(n=>[n,n+' 星以上'])],rule.rating)
    const buttons=[soft('返回',smart),action('儲存書單',async()=>{
      await save({op:'smart',id:rule.id,name:name.value,category:category.value,format:format.value,state:status.value,rating:Number(stars.value)})
      smart()
    })]
    if(rule.id)buttons.push(soft('刪除書單',()=>show('刪除「'+rule.name+'」？',note('只會刪除條件，書和筆記都會保留。'),
      action('確認刪除',async()=>{await save({op:'forget',id:rule.id});smart()}))))
    show('自訂智慧書單',note('書籍必須符合所有選定條件。'),field('書單名稱',name),field('分類',category),field('格式',format),field('閱讀狀態',status),field('最低評分',stars),actions(...buttons))
  }
  function series(){
    const groups=cabinet(state().books)
    function volumes(g){
      show(g.name,soft('返回專櫃',series),note('最新 '+g.latest+'　'+gapText(g)),
        ...g.items.map(({b,label})=>row(label+' · '+b.title,summary(b),()=>details(b,()=>volumes(g)))))
    }
    const parts=[]
    for(const magazine of [false,true]){
      const entries=groups.filter(g=>g.magazine===magazine)
      parts.push(title((magazine?'雜誌':'套書')+' · '+entries.length))
      for(const g of entries)parts.push(row(g.name,g.items.length+' 本 · 最新 '+g.latest+'　'+gapText(g),()=>volumes(g)))
    }
    show('套書與雜誌',note('套書由小到大，雜誌新刊在前。可在書籍資訊的「分類與套書」填寫共同刊名與期號。月份缺口僅供參考，雙月刊等可能跳月。'),...parts)
  }
  function missing(b){
    const file=el('input')
    file.type='file'
    file.accept='.'+b.format
    show('補回原書',note(b.title+' · '+summary(b)),note('可將相同檔案放回原本的唯讀資料夾後重做健檢，或在下方選取完全相同的檔案，確認後存入'+(state().local?'本機書庫。':'Drive 私人書庫。')+'內容不符時會停止，保留原有筆記。'),
      field('選取原書',file),action('驗證並補回',()=>save({op:'replace',id:b.id},{file:file.files[0]})))
  }
  function repair(books,force=false){
    const list=el('div',null,'repairList'),checks=new Map()
    for(const b of books){
      const c=el('input')
      c.type='checkbox'
      c.checked=force||books.length===1
      checks.set(b.id,c)
      list.append(field(b.title+' · '+b.format.toUpperCase(),c))
    }
    const selectAll=soft('全選',()=>{for(const c of checks.values())c.checked=true})
    const run=action('確認修復',async progress=>{
      const ids=books.filter(b=>checks.get(b.id).checked).map(b=>b.id)
      if(!ids.length)throw Error('請先選擇書籍')
      let stopped=false
      const stop=soft('停止修復',()=>{stopped=true;stop.disabled=true;stop.textContent='處理完這本後停止'})
      const indicator=note('正在建立備份…')
      $('content').replaceChildren(indicator,stop)
      $('dialog').inert=false
      const close=$('dialog').querySelector('header button')
      close.disabled=true
      try{
        const r=await save({op:'repair',ids,force},{onProgress:(i,n)=>{
          indicator.textContent='讀取原書 '+i+' / '+n+'，請保持畫面開啟'
          return !stopped
        }})
        const {updated,unchanged,failed}=r
        const skipped=ids.length-updated.length-unchanged.length-failed.length
        show('修復結果',note('已更新 '+updated.length+' 本，無可補資料 '+unchanged.length+' 本，失敗 '+failed.length+' 本。'+(skipped?'未處理 '+skipped+' 本。':'')),
          ...failed.map(f=>note((lookup(f.id)?.title||'書籍')+' · '+f.error)),soft('重新健檢',health))
      }catch(e){show('修復未完成',note(e.message),soft('重新健檢',health))}
      finally{close.disabled=false}
    })
    show('補齊書目與封面',note('先建立備份，再逐本讀取原書。'+(force?'會使用原書封面取代目前封面。':'只補缺漏、重新連結內容相同的書檔，保留手動分類與已有封面。')+'可能用到較多行動數據。'),list,actions(selectAll,run))
  }
  async function health(){
    if(!ctx.available())return toast('請等目前的操作完成再試')
    show('書庫健檢',note('核對書目和檔案清單中…'))
    const panel=$('content').firstChild
    let status
    try{status=await send({op:'inspect'})}
    catch(e){panel.replaceChildren(note(e.message),soft('重試',health));return}
    if(!panel.isConnected||!$('dialog').open)return
    const {books}=state(),pairs=duplicates(books),gap=cabinet(books).filter(g=>g.gaps.length)
    const authors=books.filter(b=>!b.author),unknown=books.filter(b=>b.category==='待分類')
    const covers=status.covers.map(lookup).filter(Boolean),lost=status.missing.map(lookup).filter(Boolean)
    const fixable=books.filter(b=>!lost.includes(b)&&(covers.includes(b)||authors.includes(b)||unknown.includes(b)||status.relink.includes(b.id)))
    const incomplete=books.filter(b=>!lost.includes(b)&&(!b.publisher||!b.isbn||!b.description||!b.published))
    const section=(label,items)=>row(label,items.length+' 本',()=>results(label,items,health))
    show('書庫健檢',note('已核對 '+books.length+' 個版本。只比對書目和檔案清單，修復時才會讀取所選原書。'),
      ...(status.warning?[note(status.warning)]:[]),
      row('疑似重複',pairs.length+' 組',()=>show('逐組確認',soft('返回健檢',health),...pairs.map(({items,why})=>row(items.map(b=>b.title).join(' ／ '),why+' · '+items.map(b=>b.format.toUpperCase()).join('、'),()=>merge(items))))),
      section('缺少封面',covers),section('缺少作者',authors),section('待分類',unknown),
      row('找不到原書',lost.length+' 本',()=>show('找不到原書',soft('返回健檢',health),...lost.map(b=>row(b.title,summary(b),()=>missing(b))))),
      row('可能缺集或缺期',gap.length+' 組',series),
      ...(status.relink.length?[note('有 '+status.relink.length+' 份相同內容可重新連結。')]:[]),
      actions(...(fixable.length?[soft('批次修復 · '+fixable.length,()=>repair(fixable))]:[]),...(incomplete.length?[soft('補齊出版資訊',()=>repair(incomplete))]:[]),soft('整理分類',ctx.organize)))
  }
  return {smart,series,details,merge,health}
}
