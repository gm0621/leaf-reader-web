import { $,button,closeDialog,dialog,el,toast } from './common.js'
import { register,apply,latestRelease } from './release.js'

const current=$('version').querySelector('b').textContent.slice(1)

function history(){
  const section=el('section',null,'releaseNotes')
  section.append(el('h3','更新紀錄'),el('b','v1.1.0　隨身書房'))
  const list=el('ul')
  for(const line of [
    '登入頁和「我的」可安裝書房，或查看加入主畫面的步驟。',
    '登入後先顯示上次的書架，同步期間可先找書。',
    '同步中心可看上次同步時間、待傳紀錄和失敗原因。',
    '離線管理可查看容量、單本下載狀態及重試。',
    '掃描新書時可繼續閱讀，已收錄和同批重複分開計算。',
    '點版本號即可查看這份更新紀錄。'
  ])list.append(el('li',line))
  const older=el('details')
  older.append(el('summary','過去版本'))
  for(const [version,description] of [
    ['1.0.0','個人首頁、跨書摘錄、年度目標和閱讀統計'],
    ['0.9.1','獨立雜誌分類和期刊辨識'],
    ['0.9.0','六大主題、分類搜尋和條件篩選'],
    ['0.8.1','修正離線筆記同時編輯的副本識別'],
    ['0.8.0','書架自動下載與離線閱讀，連線後同步'],
    ['0.7.1','更新私人書庫名稱，縮短開書等待時間'],
    ['0.7.0','批次選書、整頁主題和分類預覽'],
    ['0.6.1','新增舊快取也能開啟的更新入口'],
    ['0.6.0','我的書架、自訂書單和版本檢查']
  ])older.append(el('p','v'+version+'　'+description))
  section.append(list,older)
  return section
}

export function setupUpdates(blocked){
  if('serviceWorker' in navigator)register().catch(()=>toast('這個瀏覽器無法安裝書房'))
  const trigger=$('version')
  trigger.onclick=async()=>{
    if(blocked()||$('dialog').open)return toast('請等目前的操作完成，再檢查更新')
    const status=el('p','正在檢查吉米書房 v'+current+'…')
    status.setAttribute('role','status')
    const actions=el('div',null,'actions')
    dialog('檢查更新',status,actions,history())
    trigger.disabled=true
    try{
      const latest=await latestRelease()
      if(latest===current){
        status.textContent='吉米書房 v'+current+' 已是最新版本。'
        actions.append(button('完成',closeDialog,'primary'))
        return
      }
      if(latest.localeCompare(current,'en',{numeric:true})<0)throw Error()
      status.textContent='發現新版 v'+latest+'，目前為 v'+current+'。更新會重新載入這一頁，可能需要重新連結 Google Drive。'
      const update=button('立即更新',async()=>{
        if(blocked()){status.textContent='請等目前的操作完成，再試一次。';return}
        const d=$('dialog')
        const prevent=e=>e.preventDefault()
        d.addEventListener('cancel',prevent)
        d.querySelector('header button').disabled=true
        actions.replaceChildren()
        status.textContent='正在安裝 v'+latest+'…'
        try{await apply(latest);location.reload()}
        catch{
          status.textContent='新版尚未準備好，請稍後再試。'
          actions.append(button('關閉',closeDialog))
        }finally{
          d.removeEventListener('cancel',prevent)
          d.querySelector('header button').disabled=false
        }
      },'primary')
      actions.append(update,button('稍後再說',closeDialog))
    }catch{
      status.textContent='目前無法檢查更新，請確認網路連線後再試。'
      actions.append(button('知道了',closeDialog))
    }finally{trigger.disabled=false}
  }
}
