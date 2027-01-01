import { $,el,button,dialog,closeDialog,put } from './common.js'

const request=(op,params={})=>put('/api/loans',{op,...params})
const stamp=ms=>new Date(ms).toLocaleString('zh-TW',{dateStyle:'medium',timeStyle:'short',hour12:false})
const dateValue=ms=>new Date(ms-new Date(ms).getTimezoneOffset()*60000).toISOString().slice(0,16)
function remaining(item,now){
  const minutes=Math.ceil((item.expires-now)/60000)
  if(item.revoked)return '已收回'
  if(minutes<=0)return '已到期'
  return '借閱中 · 剩 '+(minutes>1440?Math.ceil(minutes/1440)+' 天':minutes>60?Math.ceil(minutes/60)+' 小時':minutes+' 分鐘')
}
function panel(name,...nodes){
  const host=el('div',null,'centerInfo study loanPanel')
  host.append(...nodes)
  dialog(name,host)
  $('dialog').scrollTop=0
  return host
}
function field(text,input){
  const label=el('label',text)
  input.setAttribute('aria-label',text)
  label.append(input)
  return label
}
function action(text,job,cls='softAction'){
  const btn=button(text,async()=>{
    const d=$('dialog'),error=el('p','','centerWarning')
    error.setAttribute('role','alert')
    const host=$('content').firstChild
    host.querySelector('[role=alert]')?.remove()
    host.prepend(error)
    const stop=e=>e.preventDefault()
    d.addEventListener('cancel',stop)
    d.inert=true
    try{await job();error.remove()}
    catch(e){error.textContent=e.message;d.scrollTop=0}
    finally{d.inert=false;d.removeEventListener('cancel',stop)}
  },cls)
  return btn
}
export function lend(book){
  const duration=el('select'),end=el('input'),pin=el('input'),name=el('input')
  for(const n of [1,3,7,30])duration.add(new Option(n+' 天',n,false,n===7))
  duration.add(new Option('自訂日期與時間','custom'))
  const now=Date.now()
  Object.assign(end,{type:'datetime-local',min:dateValue(now+60000),max:dateValue(now+366*86400000),value:dateValue(now+7*86400000)})
  const custom=field('到期時間（本機時區）',end)
  custom.hidden=true
  duration.onchange=()=>{custom.hidden=duration.value!=='custom'}
  Object.assign(pin,{type:'password',placeholder:'留白即可直接閱讀',inputMode:'numeric',maxLength:4,autocomplete:'new-password'})
  Object.assign(name,{maxLength:48,placeholder:'只有你看得到，例如讀書會'})
  const submit=action('建立借閱連結',async()=>{
    if(pin.value&&!/^\d{4}$/.test(pin.value))throw Error('請輸入四位數字，或留白免密碼。')
    const days=Number(duration.value)||undefined
    const expires=days?undefined:new Date(end.value).getTime()
    if(!days&&(!end.validity.valid||!(expires>Date.now())))throw Error('請選擇未來一年內的到期時間。')
    const result=await request('create',{id:book.id,days,expires,pin:pin.value,label:name.value.trim()})
    pin.value=''
    share(result.item,result.warning)
  },'primary')
  panel('分享借閱',el('strong',book.title+' · '+book.format.toUpperCase()),
    el('p','原書須在 Google Drive「吉米書房」第一層。只分享這個版本，個人畫線、筆記與書架均不公開。'),
    field('借閱期限',duration),custom,field('四位數密碼（選填）',pin),field('分享對象備註（選填）',name),
    el('small','請只分享有權提供的書籍。持有連結的人可轉傳，無法防止截圖或另存。收回後會停止提供原書，無法追回已取得的內容。'),
    submit,button('取消',closeDialog))
}
function recall(item){
  panel('提前收回？',el('strong',item.title),el('p',(item.label?'分享給「'+item.label+'」。':'')+
    '此連結會立即失效，已開啟的閱讀頁會在下次檢查時關閉。其他借閱連結不受影響。'),
    action('確認收回',async()=>{await request('revoke',{id:item.id});await myLoans()},'danger'),
    button('取消',()=>myLoans(),'softAction'))
}
function share(item,warning){
  const link=new URL('./borrow.html',location.href)
  link.searchParams.set('v',$('version').querySelector('b').textContent.slice(1))
  link.hash=item.token
  const url=link.href
  const field=el('input'),status=el('p',warning||'')
  status.setAttribute('role','status')
  field.readOnly=true
  field.value=url
  field.setAttribute('aria-label','借閱連結')
  field.onclick=()=>field.select()
  const actions=el('div',null,'loanActions')
  const copy=button('複製連結',async()=>{
    try{await navigator.clipboard.writeText(url);status.textContent='已複製連結'}
    catch{field.focus();field.select();status.textContent='已選取網址，請長按複製。'}
  },'primary')
  const line=el('a','LINE','softAction')
  line.target='_blank'
  line.rel='noreferrer noopener'
  line.href='https://line.me/R/share?text='+encodeURIComponent('邀你閱讀《'+item.title+'》\n'+url+'\n借閱至 '+stamp(item.expires)+(item.locked?'，密碼另傳。':''))
  const qr=el('div',null,'loanQR')
  qr.hidden=true
  const toggle=button('QR Code',async()=>{
    if(!qr.childElementCount){
      const {default:create}=await import('./qr.mjs')
      const code=create(0,'M')
      code.addData(url)
      code.make()
      const img=el('img')
      img.alt='借閱連結 QR Code'
      img.src=code.createDataURL(6,24)
      qr.append(img)
    }
    qr.hidden=!qr.hidden
  },'softAction')
  actions.append(copy,line,toggle)
  panel('好友借閱',el('strong',item.title+' · '+item.format.toUpperCase()),el('small','借閱至 '+stamp(item.expires)),
    el('p',item.locked?'已設密碼，請另外告知朋友。':'任何取得連結的人都能在期限內免登入閱讀。'),
    field,actions,qr,status,button('我的分享',()=>myLoans(),'softAction'),button('提前收回',()=>recall(item),'danger'))
}
export async function myLoans(offset=0){
  const host=panel('我的分享',el('p','正在核對借閱狀態…'))
  try{
    const {items,now,more}=await request('list',{offset})
    if(!host.isConnected||!$('dialog').open)return
    host.replaceChildren(el('p',items.length?'每個連結限一本書。收回時只會停用所選連結。':'尚無借閱紀錄。從書卡的資訊圖示選「分享借閱」。'))
    for(const item of items){
      const card=el('section',null,'loanItem')
      const line=el('b',remaining(item,now),item.token?'loanActive':'')
      card.append(line,el('h3',item.title+' · '+item.format.toUpperCase()),
        el('p',(item.label||'未填備註')+(item.locked?' · 有密碼':' · 免密碼')),
        el('small','建立於 '+stamp(item.created)+'\n'+(item.revoked?'收回於 '+stamp(item.revoked):'到期於 '+stamp(item.expires))))
      if(item.token){
        const actions=el('div',null,'actions')
        actions.append(button('查看連結',()=>share(item),'softAction'),button('提前收回',()=>recall(item),'danger'))
        card.append(actions)
      }
      host.append(card)
    }
    if(offset)host.append(button('上一頁',()=>myLoans(offset-50),'softAction'))
    if(more)host.append(button('下一頁',()=>myLoans(offset+50),'softAction'))
  }catch(e){host.replaceChildren(el('p',e.message),button('重試',()=>myLoans(offset),'softAction'))}
}
