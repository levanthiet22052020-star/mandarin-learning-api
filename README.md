# Mandarin Learning API

> ⚠️ **ĐANG CHUYỂN ĐỔI SANG SUPABASE** — API này đang dần bị thay thế.
> Nền tảng mới: Postgres + Auth + RLS + Storage trên Supabase (schema + hướng dẫn
> trong thư mục `mandarin-platform/`). Web học và admin đã đọc thẳng từ Supabase
> khi điền key vào `js/config.js`.
>
> **Vai trò còn lại của API này:**
> - Xuất dữ liệu (`/api/_export/all`) cho script import vào Supabase một lần
> - Route **AI sinh bài học** (`/api/admin/generate-lesson*`, gọi Gemini) —
>   admin vẫn dùng; về sau sẽ chuyển sang Supabase Edge Functions
>
> **Ngừng dùng khi:** web + admin chạy hoàn toàn trên Supabase và AI đã chuyển sang Edge Function.
> Đặc biệt không giữ endpoint `/api/_import` và `/api/_reset` public (không có auth) khi còn dữ liệu thật.

Backend REST API cho web học tiếng Trung HSK Bài 12. Quản lý từ vựng, hội thoại, bài tập (4 loại) qua HTTP.

Viết bằng **Node.js + Express**, lưu dữ liệu vào file `data/db.json` (JSON file-based, không cần cài DB).

## 🚀 Chạy local

```bash
cd mandarin-learning-api
npm install
npm run seed    # Khởi tạo db.json từ seed.json (lần đầu)
npm start       # Chạy server tại http://localhost:4000
```

Server chạy tại `http://localhost:4000`.

## 📦 Deploy lên Render

Render → **New → Web Service** → connect repo `mandarin-learning-api`:

| Setting | Value |
|---------|-------|
| **Environment** | Node |
| **Build Command** | `npm install` |
| **Start Command** | `npm start` |
| **Plan** | Free |

Sau khi deploy xong, Render sẽ cấp URL dạng:
```
https://mandarin-learning-api.onrender.com
```

Copy URL đó, dán vào 2 file `js/config.js` của `mandarin-learning-web` và `mandarin-learning-admin` (thay giá trị `API_BASE`).

> ⚠️ **Lưu ý Render Free Tier**: Server sẽ ngủ sau 15 phút không có request. Lần gọi đầu sau khi ngủ mất ~30s để wake up. Cần luôn online thì nâng gói Starter ($7/tháng).

## 🔌 REST API Endpoints

### Tổng quan
| Method | Endpoint | Mô tả |
|--------|----------|-------|
| `GET` | `/api` | Thông tin tổng (collections, số item) |
| `GET` | `/api/:collection` | List tất cả item |
| `GET` | `/api/:collection/:id` | Lấy 1 item |
| `POST` | `/api/:collection` | Thêm item |
| `PUT` | `/api/:collection/:id` | Sửa item |
| `DELETE` | `/api/:collection/:id` | Xóa item |
| `GET` | `/api/_export/data.js` | Xuất file `data.js` cho web học |
| `GET` | `/api/_export/all` | Xuất toàn bộ dữ liệu dạng JSON |
| `POST` | `/api/_import` | Import toàn bộ dữ liệu |
| `POST` | `/api/_reset` | Reset về seed mặc định |

### Collections (8 loại)
`vocab` · `warmup` · `dialogs` · `fill` · `sort` · `match` · `mc` · `convo`

### Ví dụ
```bash
# Lấy danh sách từ vựng
curl http://localhost:4000/api/vocab

# Thêm từ mới
curl -X POST http://localhost:4000/api/vocab \
  -H "Content-Type: application/json" \
  -d '{"zh":"学习","py":"xuéxí","vn":"học tập","pos":"Động từ","lesson":1}'

# Sửa từ id=1
curl -X PUT http://localhost:4000/api/vocab/1 \
  -H "Content-Type: application/json" \
  -d '{"vn":"thời tiết (đã sửa)"}'

# Xóa từ id=1
curl -X DELETE http://localhost:4000/api/vocab/1
```

## 🗂️ Cấu trúc folder

```
mandarin-learning-api/
├── src/
│   ├── server.js        # Express server + routes
│   ├── store.js         # JSON file-based storage layer
│   ├── exportJs.js      # Sinh data.js từ DB
│   ├── seed.js          # Script: khởi tạo db.json từ seed.json
│   └── exportJs-cli.js  # Script: xuất data.js ra file
├── data/
│   ├── seed.json        # Dữ liệu seed (committed)
│   └── db.json          # DB runtime (gitignored)
├── package.json
└── README.md
```

## 🛠️ Scripts

```bash
npm start         # Chạy production
npm run dev       # Chạy với --watch (auto reload khi sửa file)
npm run seed      # Khởi tạo / reset db.json
npm run export-js # Xuất data.js ra data/data.js
```
