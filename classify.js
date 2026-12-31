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
export const categories = ['待分類',...Object.keys(rules)]
export function classify({title='',subject='',description='',filename='',excerpt='',toc=''}) {
  const sources = [[subject,9],[title+' '+filename,6],[toc,3],[description,2],[excerpt,1]]
  const scores = Object.entries(rules).map(([category,words])=>{
    let score=0, reason=''
    const re = new RegExp(words,'gi')
    for(const [value,weight] of sources) {
      const hits = new Set(value.normalize('NFKC').toLowerCase().match(re))
      if (hits.size && !reason) reason=[...hits].slice(0,2).join('、')
      score+=weight*Math.min(3,hits.size)
    }
    return {category,score,reason}
  }).sort((a,b)=>b.score-a.score)
  return scores[0].score>=3 && scores[0].score>scores[1].score ? scores[0] : {category:'待分類',reason:''}
}
