# 驗證報告

執行時間：2026-12-24T12:50:23.844Z
模式：full
結果：154/154 通過

| 檢查 | 結果 | 說明 |
|---|---|---|
| 載入 data/manifest.js | ✅ |  |
| 載入 data/research.js | ✅ |  |
| 載入 data/guides.js | ✅ |  |
| 載入 data/skills.js | ✅ |  |
| 載入 data/case.js | ✅ |  |
| 載入 data/process.js | ✅ |  |
| 載入 data/io.js | ✅ |  |
| 載入 data/platforms.js | ✅ |  |
| 載入 data/sources.js | ✅ |  |
| 載入 data/extra.js | ✅ |  |
| 研究文件 ≥ 7 章 | ✅ | 8 章 |
| 六個平臺教學 + 部署文件 | ✅ | chatgpt,claude,grok,glm,deepseek,gemini,data-protection,deployment |
| Skills 涵蓋六平臺 + shared | ✅ | chatgpt,claude,deepseek,gemini,glm,grok,shared |
| 每個平臺都有 SKILL.md 或 system-prompt.md | ✅ |  |
| references/ 的 .md 複本標題與母本一致 | ✅ | 13 份 |
| 所有引用的來源 ID 都存在於來源表 | ✅ | 69 個 ID |
| 每筆來源都有 verification、url（可為 null）、date、accessed | ✅ |  |
| 待驗證清單每項都有合法 status | ✅ |  |
| 待驗證項目都寫出了下一步（how） | ✅ | 12 項待處理 |
| 已完成項目都有 resolvedAt 日期 | ✅ | 6 項已完成 |
| 證據檔已嵌入網站 | ✅ | 10 份 |
| 流程步驟 derivedFrom 指向存在的步驟 | ✅ |  |
| 流程步驟引用的 I/O 都存在 | ✅ |  |
| JSON 有效 skills/shared/input-schema.json | ✅ |  |
| JSON 有效 skills/shared/output-schema.json | ✅ |  |
| JSON 有效 skills/grok/tool-definitions.json | ✅ |  |
| JSON 有效 skills/glm/claude-code-settings.example.json | ✅ |  |
| index.html 限制資源、連線與來源資訊 | ✅ |  |
| 404.html 限制資源、連線與來源資訊 | ✅ |  |
| index.html 有 OG／Twitter 卡片與 canonical | ✅ |  |
| index.html 恰好一個空的 last-updated <meta>（部署時才填得進最後更新時間） | ✅ |  |
| 站點檔案存在 robots.txt | ✅ |  |
| 站點檔案存在 sitemap.xml | ✅ |  |
| 站點檔案存在 .nojekyll | ✅ |  |
| 站點檔案存在 404.html | ✅ |  |
| canonical、og:url、sitemap.xml、robots.txt 的網址一致 | ✅ |  |
| 下載檔存在 downloads/skills-chatgpt.zip | ✅ |  |
| 下載檔存在 downloads/skills-claude.zip | ✅ |  |
| 下載檔存在 downloads/skills-deepseek.zip | ✅ |  |
| 下載檔存在 downloads/skills-gemini.zip | ✅ |  |
| 下載檔存在 downloads/skills-glm.zip | ✅ |  |
| 下載檔存在 downloads/skills-grok.zip | ✅ |  |
| 下載檔存在 downloads/skills-shared.zip | ✅ |  |
| 下載檔存在 downloads/skills-all-platforms.zip | ✅ |  |
| 下載檔存在 downloads/synthetic-example-data.zip | ✅ |  |
| 無 API 金鑰樣式字串 | ✅ |  |
| 首頁渲染 | ✅ |  |
| 首頁導向資料保護頁且標題層級正確 | ✅ |  |
| 導覽 #/methodology | ✅ | 方法論導覽 |
| 導覽 #/process | ✅ | 可執行流程 本專案推論框架 |
| 導覽 #/io | ✅ | Inputs／Outputs 對照 |
| 導覽 #/platforms | ✅ | 平臺比較 |
| 導覽 #/skills | ✅ | Skills 專區 |
| 導覽 #/guides | ✅ | 安裝與使用教學 |
| 導覽 #/case | ✅ | 案例互動展示：Northwind Precision 合成資 |
| 導覽 #/sources | ✅ | 證據與來源 |
| 導覽 #/deploy | ✅ | 部署與維護 |
| 斷線後仍可閱讀完整資料保護指引 | ✅ |  |
| 方法論章節切換 | ✅ | /methodology?doc=01-definition |
| 目錄錨點：同章且元素存在 | ✅ | 1-2-gartner-的目標與主張-gartner-明確陳述 |
| Tabs 方向鍵切換 | ✅ | /methodology?doc=02-relations |
| Skip link 不改變頁面 | ✅ |  |
| 全站搜尋回傳結果 | ✅ | 12 筆 |
| 搜尋 ARIA：aria-expanded 更新且結果為 option | ✅ |  |
| 搜尋鍵盤導覽：aria-activedescendant | ✅ |  |
| 搜尋片段含 mark | ✅ |  |
| 資料保護搜尋導向完整指引 | ✅ |  |
| I/O 必要性篩選 | ✅ | 16 → 7 |
| I/O 階段篩選 | ✅ |  |
| Skills 一鍵複製（剪貼簿） | ✅ | 5797 字元 |
| Skills 檔案下載 | ✅ | SKILL.md |
| Skills 原始碼檢視、複製、下載保留 frontmatter | ✅ | 三者皆與原文（含 frontmatter）相同 |
| Skills ZIP 下載 | ✅ |  |
| 九個下載包的完整摘要及複製 | ✅ |  |
| Skills 原始／渲染切換 | ✅ |  |
| Skills 渲染檢視略過 frontmatter | ✅ | 第一個元素：H2 |
| 教學平臺切換 Grok | ✅ |  |
| 案例：改善試算保留暫時緩解的發現，原始報告不變 | ✅ |  |
| 案例：清冊變更時清除試算與下載 | ✅ |  |
| 案例：權重試算顯示跨級變動，滑桿下限只往上試算 | ✅ |  |
| 案例：兩項權重聯合試算排除越界組合 | ✅ |  |
| 案例：規則卡由示範引擎的規則資料渲染 | ✅ | 與 DEMO.rulesSummary() 相同，且含預設門檻與無發現節點取值 |
| 案例：展開核對來源與試算 | ✅ |  |
| 案例：展開核對拓樸與必要條件 | ✅ |  |
| 案例：展開變更與追蹤 | ✅ |  |
| 案例：移除入口加分後的分數與優先級 | ✅ |  |
| 案例：區分身分信任與網路可達性 | ✅ |  |
| 案例：P1 首次複核期限 | ✅ |  |
| 案例：移除情資後顯示缺漏警示 | ✅ |  |
| 案例：移除拓樸後無路徑假設 | ✅ |  |
| 案例：清冊完整度調整 | ✅ |  |
| 案例：風險胃納切換改變 P1 數 | ✅ | 8 → 14 |
| 案例：輸出 JSON 下載 | ✅ |  |
| 案例：複製報告 Markdown | ✅ |  |
| 管理摘要：網頁、JSON 與 Markdown 均遮罩標題和對象，技術明細保留授權資料 | ✅ |  |
| 原始清冊排除資產後不顯示備份缺口 | ✅ |  |
| 一般企業：網頁下載與驗收結果一致 | ✅ |  |
| 中小企業：網頁下載與驗收結果一致 | ✅ |  |
| 金融業：網頁下載與驗收結果一致 | ✅ |  |
| 製造業與 OT：網頁下載與驗收結果一致 | ✅ |  |
| 混合雲：網頁下載與驗收結果一致 | ✅ |  |
| 資料缺漏：網頁下載與驗收結果一致 | ✅ |  |
| 矛盾輸入：網頁下載與驗收結果一致 | ✅ |  |
| 未授權：中止分析與匯出 | ✅ |  |
| 來源頁所有連結為 http(s) | ✅ | 67 個連結 |
| 來源頁類型篩選 | ✅ |  |
| 來源頁查證等級篩選 | ✅ |  |
| 來源頁：證據檔附錄可展開 | ✅ |  |
| 部署頁：標題層級無跳級 | ✅ |  |
| 行動裝置 390px：所有路由無水平捲動 | ✅ |  |
| 行動裝置 320px：無水平捲動 | ✅ |  |
| 行動裝置：漢堡選單開啟 | ✅ |  |
| 行動裝置 401px：dock 的中英標籤都只占一行、不超出格子 | ✅ |  |
| 無障礙：skip link、lang、aria-current | ✅ |  |
| 對比：主要按鈕 ≥ 4.5 | ✅ | 18.58 |
| 對比：深色主題強調色元素 ≥ 4.5 | ✅ | 5.14 |
| 儲存庫連結顯示狀態符合 REPO_PUBLIC=true | ✅ | 實際 顯示 |
| 最後更新時間：沒填時 topbar 與頁尾都不顯示（元素存在） | ✅ |  |
| 最後更新時間：填了時 1280px 的 topbar 顯示臺北時間、頁尾不顯示 | ✅ | 最後更新：2026-10-18 00:30（UTC+8）｜2026-10-17T16:30:00+00:00 |
| 最後更新時間：填了時 390px 的 topbar 隱藏、頁尾顯示同一段文字 | ✅ | 最後更新：2026-10-18 00:30（UTC+8） |
| 最後更新時間：填了時 1100px 的 topbar 隱藏、頁尾顯示（topbar 放不下，否則搜尋框會被擠窄） | ✅ | 最後更新：2026-10-18 00:30（UTC+8） |
| 搜尋框：填了時 901px 至少 160px | ✅ |  |
| 搜尋框：填了時 1151px 至少 160px（時間在 topbar 的最窄寬度） | ✅ |  |
| topbar：1920px 時搜尋框到了 max-width，右側按鈕仍靠右 | ✅ |  |
| 語言切換：預設中文（<html lang="zh-Hant">、側欄第一項是首頁） | ✅ | zh-Hant｜首頁 |
| 語言切換：中文模式下搜尋結果的種類標籤是中文 | ✅ | 來源、研究、研究 |
| 語言切換：頁首有 #lang-btn | ✅ |  |
| 語言切換：按下後 <html lang="en">、側欄第一項是 Home、頁尾含 Gartner, Inc. | ✅ | en｜Home |
| 語言切換：路由與捲動位置不變，<title> 改成英文 | ✅ | #/process｜400→400｜Executable process · Preemptive Cybersecurity Playbook |
| 語言切換：切換鈕的 aria-label 寫出目前語言與切換後的語言 | ✅ | 切換介面語言（目前：中文，按下切換為 English）｜Switch interface language (current: English; switch to Chinese) |
| 語言切換：英文模式下頁首、側欄、行動版 dock、頁尾沒有未標示的中文 | ✅ |  |
| 語言切換：英文模式下首頁沒有未標示的中文（只有中文的內容標 lang="zh-Hant"） | ✅ |  |
| 語言切換：英文模式下 #/process 的標題與內容標記是英文，沒有未標示的中文 | ✅ | Executable process Project inference fra |
| 語言切換：英文模式下 #/io 的標題與內容標記是英文，沒有未標示的中文 | ✅ | Inputs / Outputs |
| 語言切換：英文模式下 #/platforms 的標題與內容標記是英文，沒有未標示的中文 | ✅ | Platform comparison |
| 語言切換：英文模式下 #/sources 的標題與內容標記是英文，沒有未標示的中文 | ✅ | Evidence & sources |
| 語言切換：英文模式下方法論的章節選單是英文（title_en） | ✅ | 0. Research method, evidence grading and limitations |
| 語言切換：英文模式下 #/methodology 的標題是英文、有「僅中文」標示，沒有未標示的中文 | ✅ | Methodology｜標示 1 |
| 語言切換：英文模式下 #/skills 的標題是英文、有「僅中文」標示，沒有未標示的中文 | ✅ | Skills library｜標示 1 |
| 語言切換：英文模式下 #/guides 的標題是英文、有「僅中文」標示，沒有未標示的中文 | ✅ | Setup guides｜標示 1 |
| 語言切換：英文模式下 #/data-protection 的標題是英文、有「僅中文」標示，沒有未標示的中文 | ✅ | Data protection｜標示 1 |
| 語言切換：英文模式下 #/deploy 的標題是英文、有「僅中文」標示，沒有未標示的中文 | ✅ | Deployment｜標示 3 |
| 語言切換：英文模式下 #/case 的標題、區段標題與按鈕是英文，報告有「僅中文」標示，沒有未標示的中文 | ✅ | Interactive case: Northwind Pr｜1. Input data (toggle to see t｜Download full JSON (output-sch｜標示 1 |
| 語言切換：英文模式下調整權重滑桿後，案例報告照樣重算 | ✅ |  |
| 語言切換：英文模式下改善試算與決策依據沒有未標示的中文 | ✅ |  |
| 語言切換：英文模式下載的完整 JSON 與中文模式檔名相同、逐位元組相同 | ✅ | preemptive-analysis-output.json｜96252 / 96252 位元組 |
| 語言切換：英文模式下找不到頁面是英文 | ✅ |  |
| 語言切換：英文模式下中文內容照樣可以用中文搜到，種類標籤是英文，中文的標題與片段標 lang="zh-Hant" | ✅ | Source、Research、Research |
| 語言切換：英文模式下沒有結果時顯示英文 | ✅ |  |
| 語言切換：重新整理後仍是英文 | ✅ | en｜Home |
| 語言切換：英文模式下最後更新時間是英文（Last updated、半形括號） | ✅ | Last updated: 2026-10-18 00:30 (UTC+8) |
| 語言切換：英文模式下 Skills 專區的「複製」照樣複製原檔內容 | ✅ | Copy contents｜5797 / 5797 字元 |
| 語言切換：再按一次回到中文 | ✅ | zh-Hant｜首頁 |
| 無 JS 執行錯誤 | ✅ |  |
