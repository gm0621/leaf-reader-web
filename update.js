import { $,button,closeDialog,dialog,el,toast } from './common.js'
import { register,apply,latestRelease } from './release.js'

const current=$('version').querySelector('b').textContent.slice(1)

function history(){
  const section=el('section',null,'releaseNotes')
  section.append(el('h3','更新紀錄'),el('b','v1.9.0　AI 書僮'))
  const list=el('ul')
  for(const line of [
    '打開書後按「伴讀」，即可查看 AI 書僮、有聲書房及閱讀歷程。',
    '書僮能擷取章節摘要、整理重點，並從本書查找問題的相關原文。',
    '點擊引用可回原文，也能匯出 Markdown。支援相容且已安裝的本機中文模型。',
    '有聲書房提供本機朗讀、語速與睡眠計時。鎖屏播放依系統支援。',
    '支援跨裝置閱讀接力、跨書搜尋、離線釘選及剩餘時間估算。',
    '到「摘錄」建立個人知識庫，或到「我的」儲存月報與年報。'
  ])list.append(el('li',line))
  const older=el('details')
  older.append(el('summary','過去版本'))
  for(const [version,description] of [
    ['1.8.0','有聲書房、本機語音與睡眠計時'],
    ['1.7.0','智慧閱讀、跨書搜尋、接力、離線管理、個人知識庫與閱讀報告'],
    ['1.6.0','智慧探索、分類健檢與自訂首頁'],
    ['1.5.2','智慧分類、雜誌辨識與書目封面修補'],
    ['1.5.1','夜間閱讀對比、智慧翻頁方向與跨頁畫線'],
    ['1.5.0','無限書庫、雙來源篩選、增量掃描及容量提醒'],
    ['1.4.1','滑動與兩側翻頁、借閱頁快取相容性'],
    ['1.4.0','好友借閱、連結分享、LINE 與 QR Code、私人裝置自動登入'],
    ['1.3.0','私人藏書備份與還原、版本整理、書籍資訊、健檢、智慧書單和套書雜誌'],
    ['1.2.0','沉浸閱讀、閱讀設定、彩色畫線、書內搜尋、書籤和 PDF 閱讀'],
    ['1.1.0','手機安裝、快速啟動、同步中心、離線管理、背景掃描和更新紀錄'],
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
