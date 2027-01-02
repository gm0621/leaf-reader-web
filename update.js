import { $,button,closeDialog,dialog,el,toast } from './common.js'
import { register,apply,latestRelease } from './release.js'

const current=$('version').querySelector('b').textContent.slice(1)

function history(){
  const section=el('section',null,'releaseNotes')
  section.append(el('h3','更新紀錄'),el('b','v2.0.0　個人知識書房'))
  const list=el('ul')
  for(const line of [
    'NAS 可先試建全文索引，通過查詢後再建立全庫。',
    '跨書問答支援清單與分類，可回到引用原文，也能選用 Mac 本機 Ollama。',
    '從知識圖譜探索關聯，獨立筆記保留引用快照。',
    '設定閱讀計畫與每日分鐘，查看進度與近七日回顧。',
    '選定 Obsidian 資料夾後可在本次使用期間單向同步，手機支援 ZIP。',
    '首頁新增閱讀進度、整合搜尋、工具與 NAS 新書，支援自訂順序。'
  ])list.append(el('li',line))
  const older=el('details')
  older.append(el('summary','過去版本'))
  for(const [version,description] of [
    ['1.9.0','AI 書僮、原文問答、跨書摘錄與閱讀報告'],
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
