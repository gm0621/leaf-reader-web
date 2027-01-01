import { $,el,button,dialog,closeDialog,put,toast } from './common.js'
import { kinds } from './vault.js'
import { dayKey } from './journal.js'

const command=(op,id,revision)=>put('/api/vault',{op,id,revision})
const stamp=t=>new Date(t).toLocaleString('zh-TW',{hour12:false})
function action(name,job,cls='softAction'){
  const b=button(name,async()=>{
    const form=$('content'),d=$('dialog'),stop=e=>e.preventDefault()
    d.addEventListener('cancel',stop)
    d.inert=true
    try{await job()}
    catch(e){form.prepend(el('p',e.message,'danger'))}
    finally{d.inert=false;d.removeEventListener('cancel',stop)}
  },cls)
  return b
}
export async function openVault(refresh,op='list'){
  const {files,bin,error,local}=await command(op)
  const text=el('p',(local?'備份保存在這台裝置的瀏覽器。':'備份保存在 Google Drive 的「吉米書房・私人書庫」。')+
    '保留最近 7 個每日、4 個每週及 12 個操作前備份。手動備份另存。備份含閱讀紀錄及書目，不含原書、封面圖片或登入憑證。')
  const actions=el('div',null,'actions')
  actions.append(action('立即備份',()=>openVault(refresh,'manual'),'primary'),action('匯出閱讀紀錄',async()=>{
    const file=await command('export'),link=el('a')
    link.href=URL.createObjectURL(file)
    link.download='吉米書房-閱讀紀錄-'+dayKey()+'.json'
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),30000)
  }))
  if(error)actions.append(action('重試自動備份',()=>openVault(refresh,'retry')))
  const rows=el('ul',null,'centerList'),deleted=el('ul',null,'centerList')
  const append=(host,title,info,b)=>{
    const row=el('li'),desc=el('div')
    desc.append(el('b',title),el('span',info))
    row.append(desc,b)
    host.append(row)
  }
  const done=async(op,id,revision)=>{
    await command(op,id,revision)
    closeDialog()
    await refresh()
    toast('已復原，請核對書架及閱讀紀錄')
  }
  for(const f of files)append(rows,kinds[f.kind]+' · '+f.total+' 本',stamp(f.at),action('預覽',async()=>{
    const preview=await command('preview',f.id)
    dialog('預覽還原',el('p',stamp(f.at)+' · '+kinds[f.kind]+'備份'),
      el('p','目前 '+preview.current+' 本，還原後 '+f.total+' 本。將變更 '+preview.changed+' 筆紀錄，'+preview.gone+' 本移入回收區。'),
      el('p','書目、書架、清單、筆記及進度會回到備份時的狀態。套用前會先備份目前資料。無法復原已從來源刪除的原書。'),
      button('返回',()=>openVault(refresh)),...(preview.changed?[action('確認還原',()=>done('restore',f.id,preview.revision),'primary')]:[]))
  }))
  for(const b of bin)append(deleted,b.title,'保留至 '+stamp(b.until),action('復原',()=>done('recover',b.id)))
  if(!files.length)rows.append(el('li','尚無備份'))
  const info=el('div',null,'centerInfo')
  info.append(text,actions,...(error?[el('p',error,'danger')]:[]),el('h3','回收區 · '+bin.length+' 本'),
    ...(bin.length?[deleted]:[]),el('small','移除書籍後可復原 30 天，原書請保留在原處。'),el('h3','還原點'),rows)
  dialog('備份與還原',info)
}
