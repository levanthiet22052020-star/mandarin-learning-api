/* ============================================
   Mandarin Learning API · Express Server
   REST API cho admin/web quản lý nội dung HSK
   ============================================ */

const express = require('express');
const cors = require('cors');
const path = require('path');
const { Store, COLLECTIONS } = require('./store');
const { exportJs } = require('./exportJs');

const app = express();
const PORT = process.env.PORT || 4000;

// ─── Middleware ────────────────────────────
app.use(cors()); // Cho phép admin & web gọi API (khác origin khi deploy)
app.use(express.json({ limit: '5mb' }));

// Log mọi request (debug nhẹ)
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()}  ${req.method} ${req.originalUrl}`);
  next();
});

// ─── Health check ──────────────────────────
app.get('/', (req, res) => {
  res.json({
    name: 'mandarin-learning-api',
    version: '1.0.0',
    status: 'running',
    endpoints: {
      'GET /api': 'Thông tin tổng',
      'GET /api/:collection': 'List tất cả item',
      'GET /api/:collection/:id': 'Lấy 1 item theo id/index',
      'POST /api/:collection': 'Thêm item',
      'PUT /api/:collection/:id': 'Sửa item',
      'DELETE /api/:collection/:id': 'Xóa item',
      'GET /api/_export/data.js': 'Xuất file data.js cho web học',
      'POST /api/_import': 'Import toàn bộ dữ liệu',
      'POST /api/_reset': 'Reset về dữ liệu seed mặc định',
    },
  });
});

app.get('/api', (req, res) => {
  const counts = {};
  COLLECTIONS.forEach(k => { counts[k] = Store.list(k).length; });
  res.json({
    message: 'Mandarin Learning API',
    collections: COLLECTIONS,
    counts,
    updatedAt: new Date().toISOString(),
  });
});

// ─── CRUD dynamic theo collection ──────────
app.get('/api/:collection', (req, res, next) => {
  if (!COLLECTIONS.includes(req.params.collection)) return next();
  res.json(Store.list(req.params.collection));
});

app.get('/api/:collection/:id', (req, res, next) => {
  if (!COLLECTIONS.includes(req.params.collection)) return next();
  const item = Store.get(req.params.collection, req.params.id);
  if (!item) return res.status(404).json({ error: 'Không tìm thấy item' });
  res.json(item);
});

app.post('/api/:collection', (req, res, next) => {
  if (!COLLECTIONS.includes(req.params.collection)) return next();
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    return res.status(400).json({ error: 'Body phải là object JSON' });
  }
  const item = Store.add(req.params.collection, req.body);
  res.status(201).json(item);
});

app.put('/api/:collection/:id', (req, res, next) => {
  if (!COLLECTIONS.includes(req.params.collection)) return next();
  const updated = Store.update(req.params.collection, req.params.id, req.body || {});
  if (!updated) return res.status(404).json({ error: 'Không tìm thấy item để sửa' });
  res.json(updated);
});

app.delete('/api/:collection/:id', (req, res, next) => {
  if (!COLLECTIONS.includes(req.params.collection)) return next();
  const ok = Store.remove(req.params.collection, req.params.id);
  if (!ok) return res.status(404).json({ error: 'Không tìm thấy item để xóa' });
  res.json({ success: true });
});

// ─── Import / Reset toàn bộ ─────────────────
app.post('/api/_import', (req, res) => {
  const ok = Store.replaceAll(req.body || {});
  if (!ok) return res.status(400).json({ error: 'Dữ liệu import không hợp lệ' });
  res.json({ success: true, message: 'Đã import toàn bộ dữ liệu' });
});

app.post('/api/_reset', (req, res) => {
  const data = Store.reset();
  res.json({ success: true, message: 'Đã reset về seed mặc định', counts: Object.fromEntries(COLLECTIONS.map(k => [k, data[k].length])) });
});

// ─── Export data.js ─────────────────────────
// Cấu trúc trả về giống /js/data.js để web học load thẳng
app.get('/api/_export/data.js', (req, res) => {
  res.set('Content-Type', 'application/javascript; charset=utf-8');
  res.set('Cache-Control', 'no-store');
  res.send(exportJs(Store.all()));
});

// Endpoint trả JSON cho web fetch (gọn hơn parse data.js)
app.get('/api/_export/all', (req, res) => {
  res.json(Store.all());
});

// ─── 404 ────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: 'Không tìm thấy endpoint', path: req.originalUrl });
});

// ─── Error handler ──────────────────────────
app.use((err, req, res, next) => {
  console.error('[ERROR]', err);
  res.status(500).json({ error: 'Lỗi server', detail: err.message });
});

app.listen(PORT, () => {
  console.log(`\n  🚀 Mandarin Learning API chạy tại:`);
  console.log(`     http://localhost:${PORT}`);
  console.log(`     http://localhost:${PORT}/api\n`);
});
