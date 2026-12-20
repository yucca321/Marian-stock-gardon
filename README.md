# 穆穆與安的投資花園 🌸
純 HTML5 版，已發布 GitHub Pages：https://yucca321.github.io/Marian-stock-gardon/

每日自動更新：GitHub Actions 平日 07:30／16:30（Asia/Taipei）執行 `scripts/update-data.mjs`，抓 TWSE／TPEx／Stooq 美股／CoinGecko／Google News RSS 公開資料產生 `data.json` 並提交；`index.html` 載入 data.json，失敗保留內建快照。含 PWA manifest＋service worker 快取、localStorage 追蹤、伸縮分頁。無 AI 即時分析、無付費分點。
