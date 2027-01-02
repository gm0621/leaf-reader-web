// Strong evidence in the catalogue wins over incidental words in the first pages.
const rules = {
 '圖文漫畫': '漫畫|漫画|圖文書|圖文創作|圖文散文|圖像小說|manga|graphic novel|comic books',
 '文學研究': '文學史|文學批評|文學評論|文本分析|紅學|研究考訂|文學研究|literary criticism',
 '人文通識': '人文通識|人文素養|通識教育|博雅教育|社會科學概論|liberal arts',
 '生活技能': '生存指南|生存實錄|緊急應變|防災|應急避難|生活技能|生活智慧|居家修繕|survival guide',
 '商業管理': '商業|商业|行銷|營銷|营销|創業|创业|領導|领导|經營|经营|企業|企业|職場|职场|管理學|管理学|管理者|商管|品牌|商戰|會計|會計學|商務|business|marketing|management|leadership',
 '投資理財': '投資|投资|股票|股市|選股|財報|基金|理財|理财|財富|财富|金融|經濟|经济|資產|交易員|期貨|致富|巴菲特|財務自由|房地產|房市|存股|ETF|finance|investing|economics',
 '人物傳記': '名人傳|人物傳|傳記|传记|自傳|回憶錄|傳奇人生|memoir|biography',
 '親密關係': '兩性|伴侶|兩個人|愛情|親密關係|婚姻|夫妻|戀愛|分手|婚戀|親密關係|relationships|marriage',
 '運動健身': '運動|运动|健身|瑜伽|瑜珈|跑步|肌力|重訓|減脂|增肌|馬拉松|健美|棒球|籃球|fitness|workout|sports',
 '寵物照護': '寵物|犬貓|貓咪|狗狗|養貓|養狗|貓奴|毛小孩|貓行為|狗行為|訓犬|獸醫|pets',
 '心理成長': '人格|性格|心理|成長|成长|自我|療癒|疗愈|幸福|習慣|习惯|焦慮|焦虑|專注力|專注|專心|情緒|情绪|自律|溝通|沟通|效率|時間管理|时间管理|好運|微實驗|人際|思維|思维|正念|mindfulness|psychology|self.help|habits|productivity',
 '科技程式': '電腦|电脑|人工智[能慧]|機器學習|机器学习|程式|编程|軟體|软件|演算法|算法|資訊科技|計算機|计算机|資料庫|数据库|資料科學|網路技術|數據分析|開發者|\\bai\\b|computer|software|javascript|python|programming|docker|flutter|coding|machine learning|linux|\\bsql\\b',
 '文學小說': '小說|小说|文學|文学|散文|推理|詩集|诗集|詩歌|短篇|長篇|奇幻|武俠|武侠|言情|科幻|偵探|偵查小說|傳奇|fiction|literature|novel|poetry|fantasy',
 '人文歷史': '歷史|历史|文明|朝代|三國|三国|世界史|戰爭|战争|人類學|文化史|history',
 '社會議題': '社會|社会|政治|民主|法律|國際關係|公共政策|性別|新聞|社會學|人權|sociology|politics|political|society',
 '哲學宗教': '哲學|哲学|宗教|佛學|佛教|聖經|圣经|基督|道教|道德經|禪修|倫理學|philosophy|religion|buddhis',
 '親子教育': '親子|亲子|父母|教養|教养|育兒|育儿|孩子|幼兒|兒童|儿童|繪本|绘本|教育|教學|教學法|parenting|education|children',
 '生活健康': '健康|醫學|医学|飲食|饮食|營養|营养|食譜|食谱|料理|烹飪|收納|收纳|睡眠|醫療|保健|園藝|health|cooking|medicine|recipes',
 '科學自然': '科學|科学|自然|物理|化學|化学|生物|數學|数学|天文|宇宙|演化|動物|植物|生態|地球|潮汐|海洋|氣候|昆蟲|science|nature|physics|biology|math|astronomy',
 '藝術設計': '藝術|艺术|設計|设计|插畫|繪畫|绘画|美術|攝影|摄影|寫真|建築|建筑|音樂|音乐|電影|电影|美學|design|\\bart\\b|music|photography',
 '旅遊地理': '旅行|旅遊|旅游|遊記|地理|登山|健行|山徑|露營|自助遊|環島|travel|geography|hiking',
 '語言學習': '英文|英語|英语|日文|日語|日语|單字|多益|文法|語言學|語彙|外語|toeic|ielts|vocabulary|grammar'
}
// Specific topics in the main title take precedence over a publisher's broad
// subject tags, metaphors in the subtitle and examples in the first pages.
const topics=[
  ['語言學習',/英語|英文片語|多益|外語學習|日語|日文文法|韓語|法語/],
  ['科技程式',/python|程式設計|資料結構|軟體工程|數據分析|人工智慧|生成式AI|機器學習|電腦網路|演算法/i],
  ['運動健身',/慢跑|跑步|健身|肌力訓練|重訓|馬拉松|瑜伽/],
  ['生活健康',/中醫|疾病|心臟|醫療|醫學|食譜|烹飪|營養學/],
  ['心理成長',/讀懂夢|夢境解析|高敏感|拖延症/],
  ['文學小說',/哈利[．・· ]?波特|推理小說|奇幻小說|武俠小說/],
  ['科學自然',/大自然|相對論|量子力學|天體物理|諾貝爾物理|宇宙學/],
  ['人際溝通',/說話術|說到.{1,6}心坎|談判術/],
  ['親子教育',/育兒|父母|兒童|親子|養育|教養|孩子|幼兒/],
  ['文學小說',/散文集|小說|文集|隨筆|詩集|養成記|短篇集/],
  ['閱讀寫作',/讀書法|閱讀法|速讀|寫作|劇本|讀[「『《]?書[」』》]?能|文案寫作|故事創作/],
  ['行銷銷售',/\bseo\b|搜尋引擎優化|顧客|消費者|銷售|行銷|營銷|品牌定位|市場定位|用戶體驗|客戶體驗|峰值體驗|流量經營|廣告|podcast/i],
  ['職場技能',/工作方法|時間管理|筆記法|知識管理|知識複利|簡報|職涯|求職|工作術|工作效率|專案管理|職場|商務溝通|升遷|職業生涯|學習法|學習術|這樣學|學霸|第一次工作/],
  ['人際溝通',/表達力|說服力|好感度|談判|溝通|說話術|人際關係|社交技巧|演講/],
  ['經濟趨勢',/赤字|貨幣政策|央行|通膨|通貨膨脹|貿易戰|總體經濟|經濟學|產業趨勢|全球經濟/],
  ['思考決策',/系統思考|思考法|思考術|思考力|思考習慣|全局性思考|邏輯思考|批判思考|直覺思維|模型思維|認知偏誤|行為經濟|科學腦|決策|判斷力|選擇架構|賽局理論/],
  ['商業管理',/網路創業|創業模式|創業指南|創辦人|創新策略/],
  ['投資理財',/投資理財|財富自由|財務自由|自主富有|資產配置|被動收入|股票|基金|債券|理財|財報|股市|存股|財富|致富|退休金|金錢|賺錢|\betf\b/i],
  ['商業管理',/商學院|商業|商管|創業|創新管理|經營|企業|組織文化|企業文化|領導|人才管理|企業家|人力資源|用人|徵才|招募|團隊管理|轉型力|管理學|開公司/],
  ['科技程式',/晶片|半導體|航太|火箭|太空科技|量子電腦|工程師|數位科技|人工智慧|機器學習|\bai\b|spacex|程式設計|python|javascript/i],
  ['生活健康',/醫療|醫學|生理|失眠|睡眠|飲食|營養|瘦身|減重|激瘦|保健|人體|身體|疾病/],
  ['人文歷史',/人類學|世界史|歷史|文明史|維新|王朝|帝國史/],
  ['人物傳記',/傳記|回憶錄|自傳|人物誌|女王傳|名人傳/],
  ['社會議題',/社會學|社會問題|社會運動|暴力|性別|種族歧視|公共政策/],
  ['哲學宗教',/佛學|佛法|修行|宗教|倫理學|哲學|道德思辨/],
  ['心理成長',/心理|情緒|焦慮|壓力|好運|麻木|覺察|習慣|專注力|心態|自律|自信|轉念|犯錯|勇氣|正念|人格|成長|自我|天才|成功/]
]
const topicMatch=value=>{
  for(const [category,pattern] of topics){
    const hit=value.match(pattern)
    if(hit)return {category,reason:hit[0],score:15}
  }
}
function titleTopic(title){
  const [main,...rest]=title.normalize('NFKC').split(/[:｜|]/)
  return topicMatch(main)||topicMatch(rest.join(' '))
}
const weights={
  '行銷銷售':'市場營銷|客戶服務|電子商務|銷售|推銷|廣告|傳播媒體',
  '思考決策':'思考方法|行為經濟|邏輯推理|判斷力|認知科學|決策|思考技巧|解決問題',
  '閱讀寫作':'閱讀指導|閱讀方法|寫作法|寫作技巧|讀書法|劇本創作',
  '職場技能':'生涯規劃|職涯發展|工作效率|知識管理|學習方法|學習技巧',
  '人際溝通':'溝通技巧|演說|說話技巧|溝通藝術|人際關係',
  '經濟趨勢':'總體經濟|宏觀經濟|經濟政策|貨幣政策|國際貿易'
}
export const categories=['待分類','雜誌',...Object.keys(weights),...Object.keys(rules)]
// An issue belongs with other periodicals, regardless of its cover story.
// A publisher, a single mention in the text or a volume number isn't enough.
function periodical({title='',filename='',subject='',toc='',excerpt=''}){
  const clean=value=>value.normalize('NFKC').replace(/[\s_]+/g,'')
  const issue=/第[0-9零〇一二三四五六七八九十百千]{1,7}期(?!癌|治療|療程)|創刊[號号]|[01]?\d月[號号]|\bissue\s*#?\d{1,5}\b/i
  const masthead=/(?:[週周月季]刊|雜誌|杂志|學習誌|期刊|哈佛商業評論|經理人|商周|國家地理|數位時代|讀者文摘|magazine|weekly|monthly|harvardbusinessreview)/i
  const edition=/(?:19|20)\d\d(?:[年./-]?\d{1,2})?|(?:vol\.?|no\.?|#)\d+|\d{2,5}(?:期|[號号])?$/i
  const hit=reason=>({category:'雜誌',reason,score:20})
  for(const raw of [title,filename]){
    // Stop endorsements such as a weekly's annual reading list from
    // classifying the book itself. Bracketed issue prefixes are common on NAS.
    const name=clean(raw).split(/[（(]/)[0]
    if(/合訂本|合订本|精選集|文章選集|文章選粹|\d+篇文章/.test(name))continue
    const marker=name.match(issue)||raw.split(/[（(]/)[0].match(issue)
    if(/^(?:\[\d{4}[./-]?\d{2}(?:\d{2})?\])?\[\d{2,5}\](?:數位時代|今[周週]刊|商業[周週]刊|康健|經理人|天下雜誌|哈佛商業評論|互動英[語文]|經貿透視|好房網|MASTER60)/i.test(name))return hit('刊名與期別')
    if(/^(?:大師輕鬆讀|科學人(?:中文版)?|Live互動英語|Money錢)\d{4,8}$/i.test(name))return hit('刊名與日期')
    if(marker&&(!/^第[一二三四五六七八九十]期/.test(marker[0])||masthead.test(name)))return hit(marker[0])
    if(masthead.test(name)&&!/[《「].*(?:週刊|周刊|雜誌)/.test(name)&&(edition.test(name)||/^(?:今周刊|商業[周週]刊|天下雜誌|遠見雜誌|數位時代|哈佛商業評論|國家地理雜誌|讀者文摘)$/.test(name)))return hit('刊名與期別')
  }
  if(/^(?:雜誌|杂志|期刊|magazine|periodical)s?$/i.test(subject.trim()))return hit('刊物類型')
  const contents=clean(toc)
  if(issue.test(contents)&&/封面故事|本期目錄|本期焦點|本期主題|總編輯的話/.test(contents))return hit('目錄期號與專欄')
  if(/(?:本刊|本期|[週周月季]刊|雜誌|學習誌).{0,18}創刊[號号]/.test(clean(excerpt)))return hit('創刊號')
}
export function classify({title='',subject='',description='',filename='',excerpt='',toc=''}) {
  const magazine=periodical({title,filename,subject,toc,excerpt})
  if(magazine)return magazine
  const topic=titleTopic(title)
  if(topic)return topic
  const sources = [[title,10],[subject,7],[filename,4],[toc,3],[description,2],[excerpt,1]]
  const scores = Object.entries({...weights,...rules}).map(([category,words])=>{
    let score=0, reason=''
    const re = new RegExp(words,'gi')
    for(const [value,weight] of sources) {
      const hits = new Set(value.normalize('NFKC').toLowerCase().match(re))
      if (hits.size && !reason) reason=[...hits].slice(0,2).join('、')
      score+=weight*Math.min(3,hits.size)
    }
    return {category,score,reason}
  }).sort((a,b)=>b.score-a.score)
  return scores[0].score>=4 && scores[0].score>scores[1].score ? scores[0] : {category:'待分類',reason:''}
}

export function suggest(book){
  if(book.reason==='手動指定'||book.category==='雜誌'||['主題與書目比對','同書或系列','公開書目核對','刊名與期別','來源分類與書名'].includes(book.reason))return book
  const magazine=periodical(book)
  if(magazine)return magazine
  const topic=titleTopic(book.title)
  if(topic)return topic
  if(book.category!=='待分類')return book
  const candidate=classify(book)
  return candidate.category==='待分類'?book:candidate
}

// The audit is advisory. Never convert a weak clue into a batch change.
export function auditCategory(book){
  const {category,reason}=book
  const result=(level,why,to=category)=>({level,why,to})
  if(reason==='手動指定')return result('locked','已手動指定，略過自動調整')
  if(category==='雜誌')return result('clear','保留刊物分類')
  const evidence=periodical(book)||titleTopic(book.title)
  if(evidence&&category!==evidence.category)
    return result(category==='待分類'||evidence.category==='雜誌'?'check':'possible',
      '「'+evidence.reason+'」可能屬於'+evidence.category,evidence.category)
  if(category==='待分類'){
    const found=classify(book)
    return result('check',found.reason?'依據「'+found.reason+'」建議'+found.category:'書目線索不足，請自行選擇',found.category)
  }
  if(!evidence&&!reason)return result('check','缺少分類依據，請核對書名')
  return result('clear','依據「'+(evidence?.reason||reason)+'」')
}
export function bookTopics(tags=[]){
  if(!Array.isArray(tags)||tags.length>8||tags.some(t=>typeof t!=='string'||!t.trim()||t.length>24||/[，,、#＃\u0000-\u001f]/u.test(t)))
    throw Object.assign(Error('最多 8 個主題，每個限 24 字，請用逗號分隔'),{status:400})
  return [...new Set(tags.map(t=>t.trim()))]
}

// Validate the entire review before writing any rows, including stale previews.
export function reviewChanges(items,lookup){
  const fail=(message,status=400)=>{throw Object.assign(Error(message),{status})}
  if(!Array.isArray(items)||!items.length||items.length>10000)fail('請選擇要調整的分類')
  const seen=new Set()
  return items.map(item=>{
    const {id,from,category}=item||{}
    if(typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id)||seen.has(id)||!categories.includes(category))
      fail('分類格式有誤')
    seen.add(id)
    const book=lookup(id)
    if(!book||book.category!==from||book.reason==='手動指定')fail('書目已變更，請更新書架再試',409)
    const recommended=suggest(book)
    const reason=category===recommended.category?recommended.reason:'手動指定'
    return {id,category,reason,series:book.series,volume:book.volume,...(Array.isArray(book.topics)?{topics:book.topics}:{})}
  })
}
