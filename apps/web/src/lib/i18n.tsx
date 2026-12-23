import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, getStoredToken } from "@/lib/api";
import type { UiLocale } from "@/lib/types";

const STORAGE_KEY = "hyperman_locale";

export const LOCALE_OPTIONS: Array<{ id: UiLocale; label: string; shortLabel: string }> = [
  { id: "zh-CN", label: "简体中文", shortLabel: "简" },
  { id: "zh-TW", label: "繁體中文", shortLabel: "繁" },
  { id: "en-US", label: "English", shortLabel: "EN" },
];

// Idiomatic Simplified -> Traditional phrase glossary (applied before char conversion)
const S2T_PHRASES: Array<[string, string]> = [
  ["收件箱", "收件匣"],
  ["皮肤", "佈景主題"],
  ["自定义", "自訂"],
  ["默认", "預設"],
  ["设置", "設定"],
  ["软件", "軟體"],
  ["硬件", "硬體"],
  ["网络", "網路"],
  ["链接", "連結"],
  ["账号", "帳號"],
  ["账户", "帳戶"],
  ["信息", "資訊"],
  ["数据", "資料"],
  ["文件", "檔案"],
  ["文件夹", "資料夾"],
  ["代码", "程式碼"],
  ["剪贴板", "剪貼簿"],
  ["服务器", "伺服器"],
  ["守护进程", "背景服務"],
  ["刷新", "重新整理"],
  ["登录", "登入"],
  ["退出", "登出"],
  ["保存", "儲存"],
  ["搜索", "搜尋"],
  ["创建", "建立"],
  ["新建", "新增"],
  ["项目", "專案"],
  ["计划", "計畫"],
  ["快捷键", "快捷鍵"],
  ["快捷指令", "捷徑"],
  ["主屏幕", "主畫面"],
  ["支持", "支援"],
  ["启用", "啟用"],
  ["禁用", "停用"],
  ["点击", "點擊"],
  ["粘贴", "貼上"],
  ["复制", "複製"],
  ["提交", "送出"],
  ["发送", "傳送"],
  ["清空", "清除"],
  ["导出", "匯出"],
  ["导入", "匯入"],
  ["运行中", "執行中"],
  ["未连接", "未連線"],
  ["实时同步", "即時同步"],
  ["测试", "測試"],
  ["连通性", "連線測試"],
  ["拉取", "擷取"],
  ["本地", "本機"],
  ["云端", "雲端"],
  ["缓存", "快取"],
  ["日志", "日誌"],
  ["账本", "帳本"],
  ["复盘", "覆盤"],
  ["晨报", "晨報"],
  ["晚间", "晚間"],
  ["智能体", "智慧體"],
  ["界面", "介面"],
  ["菜单", "選單"],
  ["弹窗", "彈窗"],
  ["标签", "標籤"],
  ["筛选", "篩選"],
  ["排序", "排序"],
  ["状态", "狀態"],
  ["切换", "切換"],
  ["配置", "組態"],
  ["模型", "模型"],
  ["对话", "對話"],
  ["聊天", "聊天"],
  ["主题", "主題"],
  ["语言", "語言"],
  ["简体中文", "簡體中文"],
  ["繁体中文", "繁體中文"],
  ["温馨", "溫馨"],
  ["可爱", "可愛"],
  ["科幻", "科幻"],
  ["男生", "男生"],
  ["女生", "女生"],
  ["通义千问", "通義千問"],
  ["智谱", "智譜"],
];

// Compact Simplified -> Traditional pairs (deduplicated at runtime)
const S2T_CHAR_PAIRS: Array<[string, string]> = [
  [
    "万与专业丛东丝丢两严丧个丰临为丽举么义乌乐乔习乡书买乱争于亏云亚产亲亿仅从仑仓仪们价众优会伞伟传伤伦伪伯伴伸似但位低住体何余佛作你佣佩佳使来例供依侠侦侧侨侮侯侵便促俊俗保信俩俭修俯俱俸倍倒倔候借倦伦债值倾假偏做停健偶偷偿储催傲傻像僚僧僵儿允元充兄先光克免兑党兰关兴兹养兽内冈册写军农冠冬冰冲决况冷净凄准凉凌减凑凝几凡凤凭凯出击函凿刀分切刊刑划列刘则刚创初删判利别刮到制刷券刹刺刻剂剃削前剑剔剖剥剧剩剪副割劝办功加务劣动助努劫励劲劳势勃勇勉勋勒匀勾勿包匆化北匙匹区医匿十千升午半华协卑卒卓单卖南博占卡卢卫印危即却卷厂厅历厉压厌厕厘厚原去县参又双发叔取受变叙叠",
    "萬與專業叢東絲丟兩嚴喪個豐臨為麗舉麼義烏樂喬習鄉書買亂爭於虧雲亞產親億僅從侖倉儀們價眾優會傘偉傳傷倫偽伯伴伸似但位低住體何餘佛作你傭佩佳使來例供依俠偵側僑侮侯侵便促俊俗保信倆儉修俯俱俸倍倒倔候借倦倫債值傾假偏做停健偶偷償儲催傲傻像僚僧僵兒允元充兄先光克免兌黨蘭關興茲養獸內岡冊寫軍農冠冬冰沖決況冷淨淒準涼凌減湊凝幾凡鳳憑凱出擊函鑿刀分切刊刑劃列劉則剛創初刪判利別刮到制刷券剎刺刻劑剃削前劍剔剖剝劇剩剪副割勸辦功加務劣動助努劫勵勁勞勢勃勇勉勳勒勻勾勿包匆化北匙匹區醫匿十千升午半華協卑卒卓單賣南博占卡盧衛印危即卻卷廠廳歷厲壓厭廁厘厚原去縣參又雙發叔取受變敘疊",
  ],
  [
    "号叹叽吃合吉吊后吐向吓吗君吞吟否吧含听启吴吵吸吹吻吼呀呆呈告员呜呢周味呵呼命咏咐咒咖咙咨咪咬咯咱咳咸咽哀品哄哇哈响哎哑哗哟哥哨哩哪哭哮哲哺哼唁唆唇唉唐唤唬售唯唱唾啃商啊啡啤啥啦啪啬啸啼喀喂善喇喉喊喘喜喝喧喻嗅嗦嗜嗟嗡嗣嗤嗯嘛嘘嘴嘻嘿器噩噪噬喷嘱嘲回因团园困围固国图圆圈土圣在地场圾址均坊坏坐坑块坚坛坝坞坟坠坡坦坪坤拆垂垄型垒埃埋城域埠培基堂堆堕堡堤堪堰堵塌塑塔涂塘塞填境墙增墨墩壁",
    "號嘆嘰吃合吉吊後吐向嚇嗎君吞吟否吧含聽啟吳吵吸吹吻吼呀呆呈告員嗚呢周味呵呼命詠咐咒咖嚨咨咪咬咯咱咳鹹咽哀品哄哇哈響哎啞嘩喲哥哨哩哪哭哮哲哺哼唁唆唇唉唐喚唬售唯唱唾啃商啊啡啤啥啦啪嗇嘯啼喀喂善喇喉喊喘喜喝喧喻嗅嗦嗜嗟嗡嗣嗤嗯嘛噓嘴嘻嘿器噩噪噬噴囑嘲回因團園困圍固國圖圓圈土聖在地場圾址均坊壞坐坑塊堅壇壩塢墳墜坡坦坪坤拆垂壟型壘埃埋城域埠培基堂堆墮堡堤堪堰堵塌塑塔塗塘塞填境牆增墨墩壁",
  ],
  [
    "复杂机极构标栏树样档检欢残气汇汉没沪洁测浏浅温满滤点热焕爱独状现电画畅盘确码离种积稳竞笔简类紧繁红约级纪纯纳纸线组细终经结给统继续维综绿缓编缩网罗罚联脱腾节范获营蓝藏补装观视觉览规触计订认讨让记讲许论设访证评识词译试话详该询语误说请读课调谈谢贝财责账货质购贴贵贷贸费资赢赚跃转轮轻载较辅辑输辞边达迁过迈运还这进远连迟适选递逻遗邻邮醒里钟钢钥钱铁销锁锐错键镜长门闪闭问闲间阅阳阴阶际陆陈险隐难虽零雷需震静页顶项顺须顾顿预领频颗题颜额风飞饭饰饱馆马驳驻驾验骑骗骚骤鲜鸣黄齐龙",
    "複雜機極構標欄樹樣檔檢歡殘氣匯漢沒滬潔測瀏淺溫滿濾點熱煥愛獨狀現電畫暢盤確碼離種積穩競筆簡類緊繁紅約級紀純納紙線組細終經結給統繼續維綜綠緩編縮網羅罰聯脫騰節範獲營藍藏補裝觀視覺覽規觸計訂認討讓記講許論設訪證評識詞譯試話詳該詢語誤說請讀課調談謝貝財責帳貨質購貼貴貸貿費資贏賺躍轉輪輕載較輔輯輸辭邊達遷過邁運還這進遠連遲適選遞邏遺鄰郵醒裡鐘鋼鑰錢鐵銷鎖銳錯鍵鏡長門閃閉問閒間閱陽陰階際陸陳險隱難雖零雷需震靜頁頂項順須顧頓預領頻顆題顏額風飛飯飾飽館馬駁駐駕驗騎騙騷驟鮮鳴黃齊龍",
  ],
  [
    "时实对导将尔尘尝层属岁岛币帅师帐带帮广庄庆库应废开异弃张弹强归当录彻径总恳恶恼悬惊惯态戏战户扫扩执扬护报拟拥择挡挤换据损捞摆摇摊摄无旧显晒晓暂术权条核桥梦梳樱断济消润涨渐渡游源演漫激灯灵灿炼烧焦照燃爆牵犹猎猫环琐矿破硬磁祝离秘税穷竞签筛筹简粘纠纵纷练织绑绕绘绝绩绪缘缴职聪声胜脉脚脸舱艺苏苹药荣虑虚卫街补装见议讯诉诗诚诞诺谁谅谋谨谱负贡贤败贪贫贯贺赋赌赏赔赖赛赞赠赶趋踪车轨轩软轰辆辈辉辩辽迅迎返违追退逃透逐遥遭遮避邀邻郑释鉴针钉钓钮钻铃铅银铺链锅锋锦锻镇闯闷闹闻阔队阵阻附降限院陪随隔障雄雇雾霜露霸韵响颁颇愿颠飘餐饥饮饼饿驱驶骂鱼鲁鸟鸭鹅麦麻龄龟",
    "時實對導將爾塵嘗層屬歲島幣帥師帳帶幫廣莊慶庫應廢開異棄張彈強歸當錄徹徑總懇惡惱懸驚慣態戲戰戶掃擴執揚護報擬擁擇擋擠換據損撈擺搖攤攝無舊顯曬曉暫術權條核橋夢梳櫻斷濟消潤漲漸渡遊源演漫激燈靈燦煉燒焦照燃爆牽猶獵貓環瑣礦破硬磁祝離秘稅窮競簽篩籌簡黏糾縱紛練織綁繞繪絕績緒緣繳職聰聲勝脈腳臉艙藝蘇蘋藥榮慮虛衛街補裝見議訊訴詩誠誕諾誰諒謀謹譜負貢賢敗貪貧貫賀賦賭賞賠賴賽讚贈趕趨蹤車軌軒軟轟輛輩輝辯遼迅迎返違追退逃透逐遙遭遮避邀鄰鄭釋鑑針釘釣鈕鑽鈴鉛銀鋪鏈鍋鋒錦鍛鎮闖悶鬧聞闊隊陣阻附降限院陪隨隔障雄雇霧霜露霸韻響頒頗願顛飄餐飢飲餅餓驅駛罵魚魯鳥鴨鵝麥麻齡龜",
  ],
];

const CHAR_MAP: Record<string, string> = (() => {
  const m: Record<string, string> = {};
  for (const [src, dst] of S2T_CHAR_PAIRS) {
    const len = Math.min(src.length, dst.length);
    for (let i = 0; i < len; i++) {
      const s = src[i];
      const t = dst[i];
      if (s !== t && !(s in m)) {
        m[s] = t;
      }
    }
  }
  return m;
})();

export function toTraditionalChinese(input: string): string {
  let out = input;
  for (const [s, t] of S2T_PHRASES) {
    if (out.includes(s)) {
      out = out.split(s).join(t);
    }
  }
  let res = "";
  for (const ch of out) {
    res += CHAR_MAP[ch] ?? ch;
  }
  return res;
}

const MESSAGES = {
  "zh-CN": {
    // Navigation
    "nav.today": "今日驾驶舱",
    "nav.todayShort": "今日",
    "nav.chat": "AI 对话",
    "nav.chatShort": "对话",
    "nav.plugins": "插件中心",
    "nav.llm": "大模型配置",
    "nav.study": "K12 学习助手",
    "nav.inbox": "全局收件箱",
    "nav.inboxShort": "收件箱",
    "nav.todos": "Todo 待办",
    "nav.reminders": "提醒引擎",
    "nav.investing": "投资助手",
    "nav.business": "商业助手",
    "nav.agents": "AI 编程助手",
    "nav.agentsShort": "编程",
    "nav.software": "常用软件",
    "nav.softwareShort": "速查",
    "nav.toolbox": "工具箱",
    "nav.costs": "成本账本",
    "nav.obsidian": "知识笔记",
    "nav.settings": "系统设置",
    "nav.about": "关于 Hyperman",

    // Shell & Common
    "shell.searchPlaceholder": "全局搜索 Todo / 对话 / 投研 / 商业 / 软件 / Agent...",
    "shell.waitingApproval": "{n} 待审批",
    "shell.running": "{n} 运行中",
    "shell.wsOnline": "实时同步",
    "shell.wsOffline": "未连接 WS",
    "shell.shortcuts": "快捷键提示",
    "shell.quickCapture": "快速悬浮记录",
    "shell.globalSearch": "全局命令搜索",
    "shell.inspector": "上下文侧栏 (Inspector)",
    "shell.inspectorEmpty": "点击收件箱或待办条目，在此查看详情与关联上下文。",
    "shell.daemonStatus": "Daemon 状态",
    "shell.obsidianWatcher": "Obsidian 监听",
    "shell.watcherRunning": "运行中",
    "shell.watcherStopped": "未启动",
    "shell.badge": "AI 工作台",

    // Themes
    "theme.label": "界面皮肤",
    "theme.default": "默认暗夜",
    "theme.defaultDesc": "经典极客深邃暗色，沉稳护眼",
    "theme.light": "简洁白色",
    "theme.lightDesc": "极简纯净亮白，清爽高对比度",
    "theme.scifi": "科幻星际",
    "theme.scifiDesc": "男生专属 · 全息霓虹蓝 HUD + 科幻角标背景与载入特效",
    "theme.cozy": "可爱温馨",
    "theme.cozyDesc": "女生专属 · 奶油樱花粉 + 治愈角标插画与樱花载入特效",

    // Language
    "lang.label": "界面语言",
    "lang.desc": "支持简体中文、繁體中文与 English 即时切换",

    // Pairing / Auth Gate
    "auth.title": "配对 Hyperman 守护进程",
    "auth.desc": "当前未检测到本地鉴权 Token。请在 Mac 桌面端「设置与模型」复制带 Token 的配对链接打开，或在下方粘贴",
    "auth.placeholder": "粘贴 hm_... 鉴权令牌",
    "auth.submit": "保存 Token 并进入工作台",

    // Settings
    "settings.title": "系统设置、皮肤与手机配对",
    "settings.subtitle": "切换界面语言与四套主题皮肤、管理微信 ClawBot、iPhone 扫码配对、Obsidian 与热备",
    "settings.appearanceTitle": "界面语言与主题皮肤",
    "settings.appearanceSubtitle": "即时切换，并自动同步到 Mac 桌面端与 iPhone PWA",
    "settings.saved": "系统设置已保存并立即生效。",
    "settings.saveBtn": "保存设置",

    // LLM Config
    "llm.sectionTitle": "大模型 API 配置（多厂商 & 自定义）",
    "llm.sectionSubtitle": "支持 DeepSeek、智谱 GLM、通义千问、ChatGPT、Gemini、Claude 及任意自定义 OpenAI/Anthropic/Gemini 接口",
    "llm.securityHint": "API Key 独立保存在 ~/.hyperman/llm_secrets.json（0600 权限），不进入 SQLite 主库与 Obsidian 笔记，列表仅展示脱敏掩码。",
    "llm.addCustom": "添加自定义 API",
    "llm.enabled": "已启用",
    "llm.disabled": "未启用",
    "llm.defaultBadge": "默认模型",
    "llm.setDefault": "设为默认",
    "llm.keyConfigured": "已配置 Key",
    "llm.keyMissing": "未填 Key",
    "llm.configure": "配置",
    "llm.close": "收起",
    "llm.testConn": "测试连通",
    "llm.testing": "测试中...",
    "llm.fetchModels": "拉取模型",
    "llm.fetching": "拉取中...",
    "llm.save": "保存配置",
    "llm.delete": "删除",
    "llm.name": "显示名称",
    "llm.vendor": "模型厂商",
    "llm.protocol": "接口协议",
    "llm.baseUrl": "API Base URL",
    "llm.apiKey": "API Key（留空保留原值）",
    "llm.clearKey": "清空已存 Key",
    "llm.defaultModel": "默认模型",
    "llm.models": "可用模型列表（逗号分隔）",
    "llm.protocolOpenai": "OpenAI 兼容 (/chat/completions)",
    "llm.protocolAnthropic": "Anthropic 原生 (/v1/messages)",
    "llm.protocolGemini": "Google Gemini 原生 (generateContent)",
    "llm.customTitle": "新增自定义大模型 API",
    "llm.customPresetHint": "支持本地 Ollama / LM Studio、OneAPI / NewAPI、OpenRouter、硅基流动、火山方舟等",
    "llm.cancel": "取消",
    "llm.create": "创建并保存",

    // AI Chat
    "chat.title": "AI 多模型对话",
    "chat.newChat": "新对话",
    "chat.conversations": "历史会话",
    "chat.noConversations": "暂无历史对话",
    "chat.searchConv": "搜索会话...",
    "chat.selectModel": "切换模型",
    "chat.noEnabledModels": "尚未配置可用大模型",
    "chat.goConfigLlm": "去配置大模型 API",
    "chat.configLlm": "模型配置",
    "chat.systemPrompt": "系统提示词",
    "chat.temperature": "温度 (Temperature)",
    "chat.exportObsidian": "存为 Obsidian 笔记",
    "chat.clearChat": "清空消息",
    "chat.inputPlaceholder": "输入消息...（Enter 发送，Shift+Enter 换行，支持随时切换上方模型）",
    "chat.send": "发送",
    "chat.stop": "停止",
    "chat.thinking": "深度思考过程",
    "chat.streaming": "正在思考与生成...",
    "chat.copy": "复制",
    "chat.copied": "已复制",
    "chat.regenerate": "重新生成",
    "chat.saveInbox": "存入收件箱",
    "chat.emptyTitle": "开始你的专属多模型 AI 对话",
    "chat.emptySubtitle": "同一对话内可随时切换 DeepSeek / 智谱 GLM / 通义千问 / ChatGPT / Gemini / Claude 或本地模型，自动保留完整上下文。",
    "chat.unconfiguredTitle": "还没有启用任何大模型 API",
    "chat.unconfiguredDesc": "先在左侧「大模型配置」菜单中填入任意厂商的 API Key（或配置本地 Ollama），即可立即开始流畅对话。",
    "chat.pin": "置顶",
    "chat.unpin": "取消置顶",
    "chat.rename": "重命名",
    "chat.delete": "删除",
    "chat.exported": "已导出到 Obsidian：",
    "chat.savedToInbox": "已将该条回复保存到全局收件箱",
  },
  "zh-TW": {
    "nav.today": "今日駕駛艙",
    "nav.todayShort": "今日",
    "nav.chat": "AI 對話",
    "nav.chatShort": "對話",
    "nav.plugins": "外掛中心",
    "nav.llm": "大模型設定",
    "nav.study": "K12 學習助手",
    "nav.inbox": "全域收件匣",
    "nav.inboxShort": "收件匣",
    "nav.todos": "Todo 待辦",
    "nav.reminders": "提醒引擎",
    "nav.investing": "投資助手",
    "nav.business": "商業助手",
    "nav.agents": "AI 編程助手",
    "nav.agentsShort": "編程",
    "nav.software": "常用軟體",
    "nav.softwareShort": "速查",
    "nav.toolbox": "工具箱",
    "nav.costs": "成本帳本",
    "nav.obsidian": "知識筆記",
    "nav.settings": "系統設定",
    "nav.about": "關於 Hyperman",

    "shell.searchPlaceholder": "全域搜尋 Todo / 對話 / 投研 / 商業 / 軟體 / Agent...",
    "shell.waitingApproval": "{n} 待審批",
    "shell.running": "{n} 執行中",
    "shell.wsOnline": "即時同步",
    "shell.wsOffline": "未連線 WS",
    "shell.shortcuts": "快捷鍵提示",
    "shell.quickCapture": "快速懸浮記錄",
    "shell.globalSearch": "全域命令搜尋",
    "shell.inspector": "上下文側欄 (Inspector)",
    "shell.inspectorEmpty": "點擊收件匣或待辦條目，在此檢視詳情與關聯上下文。",
    "shell.daemonStatus": "Daemon 狀態",
    "shell.obsidianWatcher": "Obsidian 監聽",
    "shell.watcherRunning": "執行中",
    "shell.watcherStopped": "未啟動",
    "shell.badge": "AI 工作台",

    "theme.label": "佈景主題",
    "theme.default": "預設暗夜",
    "theme.defaultDesc": "經典極客深邃暗色，沉穩護眼",
    "theme.light": "簡潔白色",
    "theme.lightDesc": "極簡純淨亮白，清爽高對比度",
    "theme.scifi": "科幻星際",
    "theme.scifiDesc": "男生專屬 · 全息霓虹藍 HUD + 科幻角標背景與載入特效",
    "theme.cozy": "可愛溫馨",
    "theme.cozyDesc": "女生專屬 · 奶油櫻花粉 + 療癒角標插畫與櫻花載入特效",

    "lang.label": "介面語言",
    "lang.desc": "支援簡體中文、繁體中文與 English 即時切換",

    "auth.title": "配對 Hyperman 背景服務",
    "auth.desc": "目前未偵測到本機驗證 Token。請在 Mac 桌面端「設定與模型」複製帶 Token 的配對連結開啟，或在下方貼上",
    "auth.placeholder": "貼上 hm_... 驗證權杖",
    "auth.submit": "儲存 Token 並進入工作台",

    "settings.title": "系統設定、主題與手機配對",
    "settings.subtitle": "切換介面語言與四套佈景主題、管理微信 ClawBot、iPhone 掃碼配對、Obsidian 與熱備",
    "settings.appearanceTitle": "介面語言與佈景主題",
    "settings.appearanceSubtitle": "即時切換，並自動同步到 Mac 桌面端與 iPhone PWA",
    "settings.saved": "系統設定已儲存並立即生效。",
    "settings.saveBtn": "儲存設定",

    "llm.sectionTitle": "大模型 API 設定（多廠商 & 自訂）",
    "llm.sectionSubtitle": "支援 DeepSeek、智譜 GLM、通義千問、ChatGPT、Gemini、Claude 及任意自訂 OpenAI/Anthropic/Gemini 介面",
    "llm.securityHint": "API Key 獨立儲存於 ~/.hyperman/llm_secrets.json（0600 權限），不進入 SQLite 主庫與 Obsidian 筆記，清單僅顯示遮罩。",
    "llm.addCustom": "新增自訂 API",
    "llm.enabled": "已啟用",
    "llm.disabled": "未啟用",
    "llm.defaultBadge": "預設模型",
    "llm.setDefault": "設為預設",
    "llm.keyConfigured": "已設定 Key",
    "llm.keyMissing": "未填 Key",
    "llm.configure": "設定",
    "llm.close": "收合",
    "llm.testConn": "測試連線",
    "llm.testing": "測試中...",
    "llm.fetchModels": "擷取模型",
    "llm.fetching": "擷取中...",
    "llm.save": "儲存設定",
    "llm.delete": "刪除",
    "llm.name": "顯示名稱",
    "llm.vendor": "模型廠商",
    "llm.protocol": "介面協定",
    "llm.baseUrl": "API Base URL",
    "llm.apiKey": "API Key（留空保留原值）",
    "llm.clearKey": "清除已存 Key",
    "llm.defaultModel": "預設模型",
    "llm.models": "可用模型清單（逗號分隔）",
    "llm.protocolOpenai": "OpenAI 相容 (/chat/completions)",
    "llm.protocolAnthropic": "Anthropic 原生 (/v1/messages)",
    "llm.protocolGemini": "Google Gemini 原生 (generateContent)",
    "llm.customTitle": "新增自訂大模型 API",
    "llm.customPresetHint": "支援本機 Ollama / LM Studio、OneAPI / NewAPI、OpenRouter、矽基流動等",
    "llm.cancel": "取消",
    "llm.create": "建立並儲存",

    "chat.title": "AI 多模型對話",
    "chat.newChat": "新對話",
    "chat.conversations": "歷史對話",
    "chat.noConversations": "尚無歷史對話",
    "chat.searchConv": "搜尋對話...",
    "chat.selectModel": "切換模型",
    "chat.noEnabledModels": "尚未設定可用大模型",
    "chat.goConfigLlm": "前往設定大模型 API",
    "chat.configLlm": "模型設定",
    "chat.systemPrompt": "系統提示詞",
    "chat.temperature": "溫度 (Temperature)",
    "chat.exportObsidian": "存為 Obsidian 筆記",
    "chat.clearChat": "清除訊息",
    "chat.inputPlaceholder": "輸入訊息...（Enter 傳送，Shift+Enter 換行，支援隨時切換上方模型）",
    "chat.send": "傳送",
    "chat.stop": "停止",
    "chat.thinking": "深度思考過程",
    "chat.streaming": "正在思考與生成...",
    "chat.copy": "複製",
    "chat.copied": "已複製",
    "chat.regenerate": "重新生成",
    "chat.saveInbox": "存入收件匣",
    "chat.emptyTitle": "開始你的專屬多模型 AI 對話",
    "chat.emptySubtitle": "同一對話內可隨時切換 DeepSeek / 智譜 GLM / 通義千問 / ChatGPT / Gemini / Claude 或本機模型，自動保留完整上下文。",
    "chat.unconfiguredTitle": "尚未啟用任何大模型 API",
    "chat.unconfiguredDesc": "先在左側「大模型設定」選單中填入任意廠商的 API Key（或設定本機 Ollama），即可立即開始流暢對話。",
    "chat.pin": "置頂",
    "chat.unpin": "取消置頂",
    "chat.rename": "重新命名",
    "chat.delete": "刪除",
    "chat.exported": "已匯出至 Obsidian：",
    "chat.savedToInbox": "已將該則回覆儲存至全域收件匣",
  },
  "en-US": {
    "nav.today": "Today Cockpit",
    "nav.todayShort": "Today",
    "nav.chat": "AI Chat",
    "nav.chatShort": "Chat",
    "nav.plugins": "Plugins",
    "nav.llm": "LLM Models",
    "nav.study": "K12 Study",
    "nav.inbox": "Global Inbox",
    "nav.inboxShort": "Inbox",
    "nav.todos": "Todos",
    "nav.reminders": "Reminders",
    "nav.investing": "Investing",
    "nav.business": "Business",
    "nav.agents": "AI Coding",
    "nav.agentsShort": "Coding",
    "nav.software": "Software",
    "nav.softwareShort": "Apps",
    "nav.toolbox": "Toolbox",
    "nav.costs": "Cost Ledger",
    "nav.obsidian": "Notes",
    "nav.settings": "Settings",
    "nav.about": "About Hyperman",

    "shell.searchPlaceholder": "Search Todos / Chat / Investing / Business / Tools / Agents...",
    "shell.waitingApproval": "{n} Pending",
    "shell.running": "{n} Running",
    "shell.wsOnline": "Live Sync",
    "shell.wsOffline": "WS Offline",
    "shell.shortcuts": "Shortcuts",
    "shell.quickCapture": "Quick Capture",
    "shell.globalSearch": "Command Search",
    "shell.inspector": "Context Inspector",
    "shell.inspectorEmpty": "Select an inbox item or todo to inspect details and linked context.",
    "shell.daemonStatus": "Daemon Status",
    "shell.obsidianWatcher": "Obsidian Watcher",
    "shell.watcherRunning": "Active",
    "shell.watcherStopped": "Stopped",
    "shell.badge": "AI Workbench",

    "theme.label": "Skin Theme",
    "theme.default": "Midnight Default",
    "theme.defaultDesc": "Classic sleek dark slate workspace",
    "theme.light": "Clean White",
    "theme.lightDesc": "Minimal crisp pure-white high-contrast mode",
    "theme.scifi": "Cyber Sci-Fi",
    "theme.scifiDesc": "Men's Edition · Holographic cyan HUD + backdrop art & launch FX",
    "theme.cozy": "Cute Cozy",
    "theme.cozyDesc": "Women's Edition · Sakura cream + kawaii backdrop art & bloom FX",

    "lang.label": "Language",
    "lang.desc": "Switch instantly between Simplified Chinese, Traditional Chinese & English",

    "auth.title": "Pair Hyperman Daemon",
    "auth.desc": "No local auth token detected. Open the pairing URL from Mac Desktop Settings or paste",
    "auth.placeholder": "Paste hm_... bearer token",
    "auth.submit": "Save Token & Enter Workbench",

    "settings.title": "Settings, Themes & Pairing",
    "settings.subtitle": "Switch language & 4 themes, manage WeChat ClawBot, iPhone PWA pairing & backups",
    "settings.appearanceTitle": "Language & Visual Skins",
    "settings.appearanceSubtitle": "Applies immediately and syncs across Mac Desktop and iPhone PWA",
    "settings.saved": "Settings saved and applied.",
    "settings.saveBtn": "Save Settings",

    "llm.sectionTitle": "LLM API Configuration (Multi-Vendor & Custom)",
    "llm.sectionSubtitle": "Supports DeepSeek, Zhipu GLM, Qwen (Qianwen), ChatGPT, Gemini, Claude & custom OpenAI/Anthropic/Gemini APIs",
    "llm.securityHint": "API keys are isolated in ~/.hyperman/llm_secrets.json (0600 permissions), never stored in SQLite or Obsidian notes.",
    "llm.addCustom": "Add Custom API",
    "llm.enabled": "Enabled",
    "llm.disabled": "Disabled",
    "llm.defaultBadge": "Default",
    "llm.setDefault": "Set Default",
    "llm.keyConfigured": "Key Saved",
    "llm.keyMissing": "No Key",
    "llm.configure": "Configure",
    "llm.close": "Collapse",
    "llm.testConn": "Test",
    "llm.testing": "Testing...",
    "llm.fetchModels": "Fetch Models",
    "llm.fetching": "Fetching...",
    "llm.save": "Save Provider",
    "llm.delete": "Delete",
    "llm.name": "Display Name",
    "llm.vendor": "Vendor",
    "llm.protocol": "Protocol",
    "llm.baseUrl": "API Base URL",
    "llm.apiKey": "API Key (leave empty to keep existing)",
    "llm.clearKey": "Clear Saved Key",
    "llm.defaultModel": "Default Model",
    "llm.models": "Available Models (comma-separated)",
    "llm.protocolOpenai": "OpenAI Compatible (/chat/completions)",
    "llm.protocolAnthropic": "Anthropic Native (/v1/messages)",
    "llm.protocolGemini": "Google Gemini Native (generateContent)",
    "llm.customTitle": "Add Custom LLM API Provider",
    "llm.customPresetHint": "Great for Ollama / LM Studio, OneAPI / NewAPI, OpenRouter, SiliconFlow, etc.",
    "llm.cancel": "Cancel",
    "llm.create": "Create Provider",

    "chat.title": "AI Multi-Model Chat",
    "chat.newChat": "New Chat",
    "chat.conversations": "Conversations",
    "chat.noConversations": "No conversations yet",
    "chat.searchConv": "Search chats...",
    "chat.selectModel": "Switch Model",
    "chat.noEnabledModels": "No enabled LLM models",
    "chat.goConfigLlm": "Configure LLM APIs",
    "chat.configLlm": "Models",
    "chat.systemPrompt": "System Prompt",
    "chat.temperature": "Temperature",
    "chat.exportObsidian": "Export to Obsidian",
    "chat.clearChat": "Clear Messages",
    "chat.inputPlaceholder": "Type a message... (Enter to send, Shift+Enter for newline; switch models anytime above)",
    "chat.send": "Send",
    "chat.stop": "Stop",
    "chat.thinking": "Reasoning Process",
    "chat.streaming": "Thinking & streaming...",
    "chat.copy": "Copy",
    "chat.copied": "Copied",
    "chat.regenerate": "Regenerate",
    "chat.saveInbox": "Save to Inbox",
    "chat.emptyTitle": "Start a Multi-Model AI Conversation",
    "chat.emptySubtitle": "Switch seamlessly between DeepSeek, GLM, Qwen, ChatGPT, Gemini, Claude or local models within the same thread.",
    "chat.unconfiguredTitle": "No LLM API Enabled Yet",
    "chat.unconfiguredDesc": "Add an API key for any vendor (or local Ollama) in LLM Models to start chatting.",
    "chat.pin": "Pin",
    "chat.unpin": "Unpin",
    "chat.rename": "Rename",
    "chat.delete": "Delete",
    "chat.exported": "Exported to Obsidian: ",
    "chat.savedToInbox": "Saved message to Global Inbox",
  },
} as const;

export type TranslationKey = keyof (typeof MESSAGES)["zh-CN"];

function readInitialLocale(): UiLocale {
  if (typeof window === "undefined") return "zh-CN";
  const saved = window.localStorage.getItem(STORAGE_KEY);
  if (saved === "zh-CN" || saved === "en-US" || saved === "zh-TW") {
    return saved;
  }
  return "zh-CN";
}

interface I18nContextValue {
  locale: UiLocale;
  setLocale: (next: UiLocale, syncRemote?: boolean) => void;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
  tx: (zhCN: string, enUS: string, zhTW?: string) => string;
}

const I18nContext = createContext<I18nContextValue>({
  locale: "zh-CN",
  setLocale: () => {},
  t: (key) => MESSAGES["zh-CN"][key],
  tx: (zhCN) => zhCN,
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<UiLocale>(readInitialLocale);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = locale;
    }
  }, [locale]);

  const setLocale = useCallback((next: UiLocale, syncRemote = true) => {
    setLocaleState(next);
    if (typeof document !== "undefined") {
      document.documentElement.lang = next;
    }
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
    if (syncRemote && getStoredToken()) {
      void api.patchUiPreferences({ ui_locale: next }).catch(() => {});
    }
  }, []);

  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>) => {
      const table = MESSAGES[locale] ?? MESSAGES["zh-CN"];
      let raw: string = table[key] ?? MESSAGES["zh-CN"][key] ?? key;
      if (vars) {
        for (const [k, v] of Object.entries(vars)) {
          raw = raw.split(`{${k}}`).join(String(v));
        }
      }
      return raw;
    },
    [locale]
  );

  const tx = useCallback(
    (zhCN: string, enUS: string, zhTW?: string) => {
      if (locale === "en-US") return enUS;
      if (locale === "zh-TW") return zhTW ?? toTraditionalChinese(zhCN);
      return zhCN;
    },
    [locale]
  );

  return (
    <I18nContext.Provider value={{ locale, setLocale, t, tx }}>{children}</I18nContext.Provider>
  );
}

export function useI18n() {
  return useContext(I18nContext);
}
