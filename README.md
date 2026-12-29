# Stream API

直播工具後端 API 服務

## 技術棧

- Express.js
- PostgreSQL（Neon）+ [`pg`](https://node-postgres.com/)

---

## 環境變數

複製 `.env.example` 成 `.env` 後填入。

| 變數 | 必填 | 說明 |
|------|------|------|
| `DATABASE_URL` | ✅ | Neon 的 Postgres 連線字串，用 `-pooler` 那組，結尾要有 `?sslmode=verify-full` |
| `PG_POOL_MAX` | | connection pool 上限，預設 `5` |
| `PORT` | | 監聽埠，預設 `5001` |
| `ALLOWED_ORIGINS` | | CORS 白名單，逗號分隔，預設 `*` |
| `ADMIN_API_KEY` | | 歌單寫入與點歌審核的密鑰（未設定＝不驗證，只適合本機） |
| `CLIENT_API_KEY` | | 留言板與前台送出點歌的密鑰（未設定＝不驗證） |
| `TWITCH_BOT_USERNAME` / `TWITCH_PASSWORD` / `TWITCH_CHANNEL` | | Twitch 聊天室通知，任一留空則自動停用 |
| `TWITCH_CHAT_ENABLED` | | 設成 `false` 可強制關閉聊天室通知 |

建表請執行 `schema.sql`：

```bash
psql "$DATABASE_URL" -f schema.sql
```

---

## 部署（Docker Compose）

服務以 Docker Compose 跑在 VPS 上，`docker-compose.yml` 就在本目錄，只定義 `stream_api` 一個服務。

**前置條件**：外部網路 `bibi-bot_web` 必須已存在（由 `bibi-bot` 那套 compose 建立），Caddy 透過它反向代理進來。網路不存在時 `docker compose up` 會以
`network bibi-bot_web declared as external, but could not be found` 失敗。

更新部署：

```bash
git pull
```

```bash
docker compose up -d --build stream_api
```

`npm install` 在 build 過程中於容器內執行，**主機不需要安裝 node 或 npm**。帶上服務名可避免動到同一台機器上的其他容器。

環境變數來自同目錄的 `.env`（compose 的 `env_file`）。該檔不進版控，也不會被 `COPY` 進 image（`.dockerignore` 已排除）。
改完 `.env` 要重新建立容器才會生效 —— `docker restart` 沿用舊的環境變數快照，是不夠的。

驗證：

```bash
docker logs --tail 50 stream_api
```

```bash
docker exec stream_api node -e "const p=process.env.PORT||5001;fetch('http://localhost:'+p+'/songList/active').then(r=>r.text()).then(console.log).catch(e=>console.log('ERR',e.message))"
```

看到 `[INFO] Server is start running` 且第二行讀得到歌單就成功了。容器沒有對外發布埠，只在 docker 網路內由 Caddy 代理，所以從主機直接 `curl localhost:<PORT>` 不會通；base image 是 `node:22-slim`，沒有 `curl` 和 `wget`，所以用 `node -e` 搭配內建的 `fetch`。

讀不到資料時先看 `DATABASE_URL` 是不是漏了結尾的 `?sslmode=verify-full`。

> Neon 的 compute 閒置約 5 分鐘會自動休眠，休眠後的第一個請求會多個幾百毫秒喚醒時間，之後恢復正常。直播中有持續流量時不會遇到。

---

## API 文檔

### 基礎 URL

```
http://localhost:3000
```

---

## 歌單 API (`/songList`)

### 資料結構

```json
{
  "id": 1,
  "create_time": "2024-01-01 12:00:00",
  "song_title": "歌曲名稱",
  "singer": "歌手",
  "song_tags": "標籤",
  "now_playing": 0,
  "status": 1,
  "sort_order": 0
}
```

| 欄位 | 類型 | 說明 |
|------|------|------|
| `id` | INTEGER | 歌曲唯一識別碼 |
| `create_time` | DATETIME | 建立時間 |
| `song_title` | TEXT | 歌曲名稱 |
| `singer` | TEXT | 歌手名稱 |
| `song_tags` | TEXT | 歌曲標籤 |
| `now_playing` | INTEGER | 播放狀態：`0` 停止，`1` 播放中 |
| `status` | INTEGER | 歌曲狀態：`1` 活動中，`0` 已歸檔 |
| `sort_order` | INTEGER | 排序順序，數字越小越前面 |

---

### 查詢類

#### 獲取所有歌曲

```
GET /songList/
```

回傳所有歌曲（包含活動中與已歸檔）。

**回傳範例：**
```json
[
  { "id": 1, "song_title": "歌曲A", "singer": "歌手A", "status": 1, ... },
  { "id": 2, "song_title": "歌曲B", "singer": "歌手B", "status": 0, ... }
]
```

---

#### 獲取活動中歌曲

```
GET /songList/active
```

只回傳 `status = 1` 的歌曲，依 `sort_order` 升序排列。

**用途：** 前端顯示當前歌單

---

#### 獲取歷史歌曲

```
GET /songList/history
```

回傳 `status = 0` 的歌曲，依建立時間降序排列。

**用途：** 查看歷史歌單紀錄

---

#### 根據 ID 獲取歌曲

```
GET /songList/:id
```

| 參數 | 位置 | 說明 |
|------|------|------|
| `id` | URL | 歌曲 ID |

---

### 新增類

#### 新增歌曲

```
POST /songList/
```

**Body：**
```json
{
  "title": "歌曲名稱",
  "artist": "歌手名稱"
}
```

**回傳：** 新建立的歌曲物件

---

### 更新類

#### 更新歌曲資訊

```
PUT /songList/:id
```

| 參數 | 位置 | 說明 |
|------|------|------|
| `id` | URL | 歌曲 ID |

**Body：**
```json
{
  "title": "新歌曲名稱",
  "artist": "新歌手名稱"
}
```

---

#### 開始播放

```
PUT /songList/start/:id
```

將指定歌曲設為播放中（`now_playing = 1`），同時停止其他歌曲。

| 參數 | 位置 | 說明 |
|------|------|------|
| `id` | URL | 歌曲 ID |

---

#### 停止播放

```
PUT /songList/stop/:id
```

將指定歌曲停止播放（`now_playing = 0`）。

| 參數 | 位置 | 說明 |
|------|------|------|
| `id` | URL | 歌曲 ID |

---

#### 恢復歸檔歌曲

```
PUT /songList/restore/:id
```

將已歸檔的歌曲恢復為活動狀態（`status = 1`）。

| 參數 | 位置 | 說明 |
|------|------|------|
| `id` | URL | 歌曲 ID |

**回傳：**
```json
{ "message": "歌曲已恢復！" }
```

---

#### 更新單一歌曲排序

```
PUT /songList/sort/:id
```

| 參數 | 位置 | 說明 |
|------|------|------|
| `id` | URL | 歌曲 ID |

**Body：**
```json
{
  "sort_order": 0
}
```

**回傳：**
```json
{ "message": "排序更新成功！" }
```

---

#### 批量更新排序

```
PUT /songList/sort
```

一次更新多首歌曲的排序，適合拖曳排序後呼叫。

**Body：**
```json
{
  "songs": [
    { "id": 3, "sort_order": 0 },
    { "id": 1, "sort_order": 1 },
    { "id": 2, "sort_order": 2 }
  ]
}
```

**回傳：**
```json
{ "message": "已更新 3 首歌曲的排序！" }
```

---

### 刪除類

#### 歸檔歌曲（軟刪除）

```
DELETE /songList/:id
```

將歌曲設為歸檔狀態（`status = 0`），資料保留。

| 參數 | 位置 | 說明 |
|------|------|------|
| `id` | URL | 歌曲 ID |

**回傳：**
```json
{ "message": "歌曲已歸檔！" }
```

---

#### 歸檔所有歌曲（軟刪除）

```
DELETE /songList/
```

將所有活動中的歌曲設為歸檔狀態，資料保留。

**回傳：**
```json
{ "message": "歌曲已歸檔！" }
```

---

#### 永久刪除歌曲

```
DELETE /songList/hard/:id
```

從資料庫完全刪除歌曲，無法恢復。

| 參數 | 位置 | 說明 |
|------|------|------|
| `id` | URL | 歌曲 ID |

**回傳：**
```json
{ "message": "歌曲永久刪除成功！" }
```

---

#### 永久刪除所有歌曲

```
DELETE /songList/hard
```

從資料庫完全刪除所有歌曲，無法恢復。

**回傳：**
```json
{ "message": "所有歌曲永久刪除成功！" }
```

---

## 點歌 API (`/songList/order`)

### 資料結構

```json
{
  "id": 1,
  "create_time": "2024-01-01 12:00:00",
  "title": "點歌名稱"
}
```

---

#### 獲取所有點歌

```
GET /songList/order/
```

---

#### 新增點歌

```
POST /songList/order/
```

**Body：**
```json
{
  "title": "想點的歌"
}
```

---

#### 刪除點歌

```
DELETE /songList/order/:id
```

| 參數 | 位置 | 說明 |
|------|------|------|
| `id` | URL | 點歌 ID |

---

#### 刪除所有點歌

```
DELETE /songList/order/
```

---

## 留言板 API (`/messageBoard`)

### 資料結構

```json
{
  "id": 1,
  "create_time": "2024-01-01 12:00:00",
  "message": "留言內容"
}
```

---

## API 路由總覽

### 歌單 API

| 方法 | 端點 | 說明 |
|------|------|------|
| GET | `/songList/` | 獲取所有歌曲 |
| GET | `/songList/active` | 獲取活動中歌曲（已排序） |
| GET | `/songList/history` | 獲取歷史歌曲 |
| GET | `/songList/:id` | 根據 ID 獲取歌曲 |
| POST | `/songList/` | 新增歌曲 |
| PUT | `/songList/:id` | 更新歌曲資訊 |
| PUT | `/songList/start/:id` | 開始播放 |
| PUT | `/songList/stop/:id` | 停止播放 |
| PUT | `/songList/restore/:id` | 恢復歸檔歌曲 |
| PUT | `/songList/sort/:id` | 更新單一歌曲排序 |
| PUT | `/songList/sort` | 批量更新排序 |
| DELETE | `/songList/:id` | 歸檔歌曲（軟刪除） |
| DELETE | `/songList/` | 歸檔所有歌曲（軟刪除） |
| DELETE | `/songList/hard/:id` | 永久刪除歌曲 |
| DELETE | `/songList/hard` | 永久刪除所有歌曲 |

### 點歌 API

| 方法 | 端點 | 說明 |
|------|------|------|
| GET | `/songList/order/` | 獲取所有點歌 |
| POST | `/songList/order/` | 新增點歌 |
| DELETE | `/songList/order/:id` | 刪除點歌 |
| DELETE | `/songList/order/` | 刪除所有點歌 |
