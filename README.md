# 穆穆與安的投資花園 🌸
純 HTML5 版，已發布 GitHub Pages：https://yucca321.github.io/Marian-stock-gardon/

每日自動更新：GitHub Actions 平日 07:30／16:30（Asia/Taipei）執行 `scripts/update-data.mjs`，抓 TWSE／TPEx／Stooq 美股／CoinGecko／Google News RSS 公開資料產生 `data.json` 並提交；`index.html` 載入 data.json，失敗保留內建快照。含 PWA manifest＋service worker 快取、localStorage 追蹤、伸縮分頁。無 AI 即時分析、無付費分點。

2026-12-30 與小房間同步：四時段重點（早盤/盤中重點/盤後更新/夜盤）、結論標題即按鈕（綜合→走勢→環境→訊號→新聞）、歐美期貨比較條＋夜盤五步、處置/注意標籤、可出手/明天易漲 Top5、新聞趨勢權重、自動畫線、久留美看盤室深淺色。更新鏈路：Cloudflare Workers Cron 鬧鐘（mu-cron-alarm，5 個排程）定時 dispatch GitHub workflows，並提供即時報價代理 /intraday、/global、/regulation 供頁面直抓（GitHub 排程掉棒時照樣即時）；盤中個股鉅亨批次直抓只收今天報價。安的模擬只在小房間，HTML5 永遠不加入。

2026-12-30 12:15 來源/設定/UI/美工與小房間同步：設定新增來源管理（追蹤中/候補/刪除真的控制即時代理、盤中檔、盤後檔、鉅亨直抓的抓取，可新增自訂來源，存在裝置 localStorage）、欄目歸屬表、婚紗瑪麗安拱門相框＋淡淡立繪背景＋卡片酒紅金線（與小房間同一張圖）。
