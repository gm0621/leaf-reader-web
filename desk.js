import {el,button,percent} from './common.js'
import {plans,track} from './plans.js'
import {question,manageIndex} from './question.js'
import {notes} from './notebook.js'
import {atlas} from './atlas.js'
import {obsidian} from './obsidian.js'
import {report} from './journal.js'

export function desk(ctx,field){
  const tools=el('nav',null,'bookDesk')
  tools.setAttribute('aria-label','書房工具')
  for(const [name,icon,action] of [
    ['跨書問答','spark',()=>question(ctx,field?.value)],
    ['知識圖譜','planet',()=>atlas(ctx)],
    ['獨立筆記','pen',()=>notes(ctx)],
    ['閱讀計畫','growth',()=>plans(ctx)],
    ['Obsidian','sync',()=>obsidian(ctx)],
    ['NAS 索引','cloudIcon',()=>manageIndex(ctx)]
  ]){
    const tab=button(name,action)
    tab.prepend(ctx.icon(icon));tools.append(tab)
  }
  return tools
}
export function dashboard(ctx){
  const {data}=ctx,{week,streak}=report(data)
  const today=el('section',null,'deskToday')
  const plan=data.plans?.find(p=>!p.archived)
  const score=el('div'),minutes=Math.floor(week.at(-1).ms/60000)
  score.append(el('small','今日閱讀　·　連續 '+streak+' 天'),el('strong',minutes+' 分鐘'))
  const next=button('',()=>plans(ctx)),detail=el('span')
  if(plan){
    const t=track(plan,ctx)
    detail.append(el('small',plan.title+' · '+percent(t.progress)+'　'+(t.expired?'需重新安排':t.daily?'今日還差 '+t.daily+' 分鐘':'今日達標')),
      el('b',t.next?.title||(t.missing?'檢查缺少的書':'已讀完計畫書目')))
    const meter=el('progress');meter.max=plan.minutes;meter.value=t.todayMin;detail.append(meter)
  }else{
    detail.append(el('small','從每天 20 分鐘開始'),el('b','建立閱讀計畫'))
  }
  next.append(detail,ctx.icon('right'))
  today.append(score,next)
  return today
}
