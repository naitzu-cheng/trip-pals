# 旅伴 TripPals 🧳

和自己搭配的 3D 小角色一起旅行的 Web App（PWA，手機可「加到主畫面」當 App 用）。

## 功能

| 需求 | 做法 |
|---|---|
| 1. 3D 角色＋地圖＋手機定位 | 自己搭配的 Q 版角色（髮型、眼睛、衣服、帽子、動物耳朵、眼鏡、背包、所有顏色），站在 **3D 建築地圖**上，跟著 GPS 走路（有走路動畫、會轉向）。可搜尋地點、規劃步行／自行車／開車路線，大眾運輸一鍵開地圖導航（中國大陸自動改用高德地圖，其他地區用 Google 地圖） |
| 1.1 用聊天捏角色 | 直接說「短髮戴圓框眼鏡的背包客」「帽子換成黃色」，AI 會幫你搭配，可以復原。預設關閉（Claude API 要付費），需要雲端模式並[另外設定](#聊天捏角色選填) |
| 1.2 2D 紙片娃娃 | 角色可以切換成 3D 公仔或 2D 紙片，紙片也會在地圖上走路、轉身 |
| 2. 同行人分享行程＋行蹤 | 用 6 碼邀請碼加入旅程；**行程**大家共享、一起編輯；**位置**每個人自己決定要不要分享（預設關閉，關掉後位置資料會立刻刪除） |
| 3. 標註地點＋想逛/想買/想參觀 | 地圖上點 📌 或搜尋後「加入我的地點」，每個地點可新增「想逛／想買／想參觀」，支援文字、圖片、網址、打勾。**只有自己看得到** |
| 4. 多次旅遊 | 旅程列表，可以建立、編輯、刪除多趟旅程，旅程結束後保留成「回憶」 |
| 5. 筆記（攜帶清單、穿搭） | 🎒 攜帶清單（有打包進度、常用清單一鍵加入）、👗 每日穿搭（可上傳照片）、📝 備忘。**只有自己看得到** |
| 6. 記帳分帳 | 💰 記下誰付了多少、哪些人分（可平分或自訂金額），支援外幣自動換算匯率，最後算出「誰該給誰多少」，還錢後按「已還」。沒用 App 的家人也能加名字一起分帳 |
| 7. 票券與訂位 | 🎫 機票、車票、住宿、門票的訂位代號（點一下複製）、時間、QR code 截圖，可以對應到行程。同行人共享。**🔍 掃描截圖**：選一張電子機票、訂房確認、車票或登機證截圖，自動讀出訂位代號、航班、日期時間、地址（在手機上辨識，不用上傳到其他服務） |
| 8. 每日天氣 | 行程每一天旁邊顯示當地天氣、氣溫、降雨機率（出發前 16 天內才查得到） |
| 9. 旅行回憶 | 📸 照片＋一句話，依日期排成時間軸，同行人一起記錄 |
| 10. 分享行程 | 📤 把行程存成一張圖片，或複製成文字貼到 LINE，給沒裝 App 的人看 |
| 11. 匯入行程 PDF | 📄 選一份 PDF，自動拆成每天的行程和交通、行前注意事項放進筆記、必帶物品放進攜帶清單，並逐一找出地圖位置。找到的會核對名稱和距離，不確定的請你確認；找不到的可以開高德／Google 查，再貼經緯度或直接在地圖上點。可以建立新旅程，也可以加進現有的旅程。掃描檔會用文字辨識。PDF 只在裝置上處理，不會上傳 |
| 12. 離線也能看 | 看過的行程、票券、記帳、圖片會存在手機裡，沒網路也打得開（離線時不能修改） |

在電腦上測試時，可以按 🎮 **模擬模式**，點地圖讓角色走過去（不需要手機也能玩）。

## 兩種模式

- **本機模式**（預設，什麼都不用設定）：資料存在這個瀏覽器的 IndexedDB，不需要帳號。但「同行」功能無法使用。
- **雲端模式**（Supabase 免費方案）：要登入帳號，可以跨裝置同步，也能邀請同行人共享。

---

## 在電腦上執行

需要 Node.js（或任何靜態網頁伺服器）：

```bash
npx http-server trip-pals -p 5173 -c-1
```

打開 http://localhost:5173。

> 不需要 `npm install`，也不用 build。所有套件都從 CDN 載入。

---

## 部署到網路上（不需要 GitHub）

這是純靜態網站，把整個 `trip-pals` 資料夾上傳就能用。以下方式都**不需要 GitHub**，而且都會自動提供 HTTPS（手機定位必須是 HTTPS）。

### 方法 A：Netlify Drop（最簡單，大約 1 分鐘）
1. 到 https://app.netlify.com/drop（用 email 註冊即可）
2. 把 `trip-pals` 資料夾**直接拖進網頁**
3. 會得到一個網址，例如 `https://xxxx.netlify.app`。到 Site settings 可以改成好記的名字
4. 之後要更新：在網站的 Deploys 頁面，把資料夾再拖一次

### 方法 B：Cloudflare Pages（直接上傳）
1. 註冊 https://dash.cloudflare.com（email 即可）
2. Workers & Pages → Create → Pages → **Upload assets**
3. 上傳 `trip-pals` 資料夾，就會得到 `https://xxx.pages.dev`

### 方法 C：命令列
```bash
npx netlify-cli deploy --dir=trip-pals --prod
```

```bash
npx vercel trip-pals --prod
```

### 手機安裝
用手機瀏覽器打開網址：
- iPhone（Safari）：分享 → 加入主畫面
- Android（Chrome）：選單 → 安裝應用程式／加到主畫面

---

## 開啟雲端模式（要和同行人共享時才需要）

1. 到 https://supabase.com 註冊（**可以用 email 註冊，不用 GitHub**），建立一個新 Project（選離你近的區域，例如 Tokyo 或 Singapore）
2. 左側 **SQL Editor** → New query → 把 [`supabase/schema.sql`](supabase/schema.sql) 整份貼上 → **Run**
3. 左側 **Project Settings → API**，複製 `Project URL` 和 `anon public` key，填進 [`js/config.js`](js/config.js)：
   ```js
   window.TRIPPALS_CONFIG = {
     SUPABASE_URL: 'https://xxxx.supabase.co',
     SUPABASE_ANON_KEY: 'eyJhbGciOi...',
   };
   ```
   （anon key 本來就是公開給前端用的，安全性由資料庫的 Row Level Security 控制）
4. **Authentication → URL Configuration**：Site URL 填你部署後的網址
5. （選填）**Authentication → Providers → Email**：關閉「Confirm email」，註冊後就不用收確認信
6. 重新部署（把資料夾再上傳一次）

### 隱私設計（由資料庫強制執行，不是只靠前端隱藏）
- 地點、想逛/想買清單、筆記、圖片：只有本人讀得到
- 行程：同一趟旅程的成員才讀得到
- 位置：只有在對方「開啟分享」時，同旅程成員才讀得到；關閉分享時會刪除位置資料
- 圖片存在私人的 Storage bucket，透過 1 小時有效的簽名網址顯示

> Supabase 免費專案如果 7 天沒有人使用會暫停，到後台按一下 Restore 就能恢復。

---

## 聊天捏角色（選填）

使用者說的話 → Supabase Edge Function `avatar-chat` → Claude API → 回傳要改哪些造型。API key 只放在 Supabase 的 Secrets，**不要寫進 `js/config.js`**（那裡是公開的）。

1. 到 https://platform.claude.com 建立 API key（需要儲值；和 claude.ai 的訂閱是分開計費的）。建議順便設定每月花費上限
2. Supabase → **SQL Editor** 執行 [`supabase/migrations/006_avatar_chat.sql`](supabase/migrations/006_avatar_chat.sql)
3. Supabase → **Edge Functions → Secrets**，新增：

   | 名稱 | 內容 |
   |---|---|
   | `ANTHROPIC_API_KEY` | 剛剛的 API key |
   | `AVATAR_MODEL`（選填） | 預設 `claude-opus-5-6`；想省錢可填 `claude-haiku-5-5` |
   | `AVATAR_DAILY_LIMIT`（選填） | 每人每天可以聊幾句，預設 30 |

4. Supabase → **Edge Functions → Deploy a new function → Via Editor**，名稱填 `avatar-chat`，把 [`supabase/functions/avatar-chat/index.ts`](supabase/functions/avatar-chat/index.ts) 整份貼上後部署
5. 在這個函式的設定裡關閉「Verify JWT」（函式自己會檢查登入，沒登入的人不能用）
6. 把 [`js/config.js`](js/config.js) 的 `AVATAR_CHAT` 改成 `true`，重新部署後聊天框就會出現

---

## 資料庫更新紀錄

如果你在某次更新**之前**就已經建立了 Supabase 專案，請到 Supabase → SQL Editor 依序執行還沒跑過的更新檔（每個只要執行一次）：

| 檔案 | 內容 |
|---|---|
| [`supabase/migrations/002_itinerary_position.sql`](supabase/migrations/002_itinerary_position.sql) | 行程可以手動排序 |
| [`supabase/migrations/003_private_share.sql`](supabase/migrations/003_private_share.sql) | 用密碼把自己的地點 / 筆記分享給同行夥伴 |
| [`supabase/migrations/004_itinerary_transport.sql`](supabase/migrations/004_itinerary_transport.sql) | 行程可以填寫交通方式 |
| [`supabase/migrations/005_trip_tools.sql`](supabase/migrations/005_trip_tools.sql) | 記帳分帳、票券與訂位、旅行回憶 |
| [`supabase/migrations/006_avatar_chat.sql`](supabase/migrations/006_avatar_chat.sql) | 聊天捏角色的每日次數限制 |

新建立的專案請先執行 `schema.sql`，再依序執行 `migrations/` 裡的檔案（002、004、005、006 已包含在 schema.sql，可略過）。

---

## 使用的免費服務（都不需要 API key，只有選填的聊天捏角色例外）

| 用途 | 服務 |
|---|---|
| 3D 地圖圖資 | [OpenFreeMap](https://openfreemap.org)（OpenStreetMap 資料）＋ MapLibre GL |
| 3D 角色 | Three.js（用基本幾何形狀組成，不需要模型檔） |
| 地點搜尋 | Nominatim（OpenStreetMap）＋ Photon（模糊搜尋）＋ 日本國土地理院（日本地址），也支援經緯度與 Google 地圖網址 |
| 路線規劃 | OSRM（routing.openstreetmap.de） |
| 大眾運輸 | 開啟 Google 地圖導航（深層連結）；中國大陸的地點改開高德地圖（uri.amap.com 免費連結，不需 API key） |
| 天氣 | [Open-Meteo](https://open-meteo.com) |
| 匯率 | [ExchangeRate-API 免費版](https://www.exchangerate-api.com/docs/free)（open.er-api.com） |
| 票券掃描 | [Tesseract.js](https://tesseract.projectnaptha.com)（文字辨識）＋ [ZXing](https://github.com/zxing-js/library)（條碼），都在手機上執行 |
| 讀取 PDF | [PDF.js](https://mozilla.github.io/pdf.js/)，在手機上執行 |
| 匯入時補查地點（選填） | 高德「Web 服務」key 或 Google Places API (New) key，在匯入畫面填寫，只存在自己的瀏覽器 |
| 介面 | Preact + htm（不需要 build） |

如果之後想改用 Google Maps 的地點資料或大眾運輸 API，需要申請 Google Maps Platform API key 並綁定帳單。可以改寫 `js/geo.js` 裡的 `searchPlaces` 和 `route` 函式。

## 檔案結構

```
trip-pals/
├─ index.html            入口
├─ css/style.css         樣式
├─ js/
│  ├─ config.js          雲端設定（Supabase）
│  ├─ main.js            App 主體、定位、同行人同步
│  ├─ store.js           資料層（本機 IndexedDB / 雲端 Supabase 同一套 API）
│  ├─ avatar.js          3D 角色產生器
│  ├─ paper.js           2D 紙片娃娃（把 3D 角色拍成貼紙再組起來走路）
│  ├─ map.js             3D 地圖 + 角色圖層
│  ├─ geo.js             搜尋、路線、Google／高德地圖連結
│  ├─ china.js           中國大陸範圍判斷（決定用高德還是 Google）
│  ├─ money.js           記帳：匯率、分帳計算
│  ├─ weather.js         每日天氣
│  ├─ export.js          行程匯出成圖片／文字
│  ├─ scan.js            掃描票券截圖（文字辨識＋條碼）
│  ├─ pdf-import.js      匯入 PDF：讀文字與表格，拆成行程／交通／筆記
│  ├─ placefind.js       匯入時自動找地點、高德座標轉換
│  ├─ hant.js            繁簡對照（只用來比對地名）
│  ├─ images.js          上傳前壓縮圖片
│  ├─ ui.js / consts.js  共用元件、常數
│  └─ views/             各畫面
├─ supabase/schema.sql   雲端資料庫結構與權限
├─ supabase/functions/   聊天捏角色的伺服器端程式
├─ manifest.webmanifest  PWA 設定
└─ sw.js                 離線快取
```

## 之後想做成真正的 App（上架 App Store / Google Play）
這個專案可以用 [Capacitor](https://capacitorjs.com) 包成 iOS/Android App，程式幾乎不用改。但上架需要開發者帳號（Apple 每年 US$99、Google 一次 US$25），iOS 還需要 Mac 才能打包。
