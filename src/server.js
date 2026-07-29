/* ============================================
   Mandarin Learning API · Express Server
   REST API cho admin/web quản lý nội dung HSK
   ============================================ */

const express = require('express');
const cors = require('cors');
const path = require('path');
const { Store, COLLECTIONS, LESSON_LINKED } = require('./store');
const { exportJs } = require('./exportJs');
const Auth = require('./auth');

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

// ─── Auth middleware ───────────────────────
// requireAuth: mọi route ghi (sửa/xóa dữ liệu) phải có session hợp lệ
function requireAuth(req, res, next) {
  const header = req.headers['authorization'] || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  const user = token ? Auth.getUserBySession(token) : null;
  if (!user) {
    return res.status(401).json({ error: 'Chưa đăng nhập hoặc phiên đã hết hạn' });
  }
  req.user = user; // gắn user cho handler dùng
  next();
}
// requireAdmin: chỉ admin (vd: quản lý user)
function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Cần quyền admin' });
  }
  next();
}

// ─── Health check ──────────────────────────
app.get('/', (req, res) => {
  res.json({
    name: 'mandarin-learning-api',
    version: '1.0.0',
    status: 'running',
    endpoints: {
      'GET /api': 'Thông tin tổng',
      'GET /api/lessons': 'Danh sách bài học (công khai)',
      'GET /api/:collection': 'List tất cả item, hỗ trợ ?lessonId=xxx (công khai)',
      'GET /api/:collection/:id': 'Lấy 1 item theo id (công khai)',
      'POST /api/:collection': 'Thêm item (cần đăng nhập)',
      'PUT /api/:collection/:id': 'Sửa item (cần đăng nhập)',
      'DELETE /api/:collection/:id': 'Xóa item (cần đăng nhập)',
      'GET /api/_export/data.js': 'Xuất data.js cho web học (công khai)',
      'GET /api/_export/all': 'Xuất JSON toàn bộ (công khai)',
      'POST /api/_import': 'Import toàn bộ dữ liệu (cần đăng nhập)',
      'POST /api/_reset': 'Reset về seed (cần đăng nhập)',
      'POST /api/_auth/login': 'Đăng nhập → nhận token',
      'POST /api/_auth/logout': 'Đăng xuất',
      'GET /api/_auth/me': 'Thông tin user hiện tại (cần token)',
      'GET /api/_users': 'DS user (cần admin)',
      'POST /api/_users': 'Thêm user (cần admin)',
      'PUT /api/_users/:id': 'Đổi mật khẩu / role (cần admin)',
      'DELETE /api/_users/:id': 'Xóa user (cần admin)',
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

// ─── Auth routes (đăng nhập / đăng xuất / me) ───
app.post('/api/_auth/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: 'Thiếu tên đăng nhập hoặc mật khẩu' });
  }
  const user = Auth.findUser(username);
  if (!user || !Auth.verifyPassword(password, user.passwordHash)) {
    return res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu không đúng' });
  }
  const token = Auth.createSession(user);
  const { passwordHash, ...safe } = user;
  res.json({ token, user: safe });
});

app.post('/api/_auth/logout', (req, res) => {
  const header = req.headers['authorization'] || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  Auth.destroySession(token);
  res.json({ success: true });
});

app.get('/api/_auth/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

// ─── Quản lý user (chỉ admin) ──────────────
app.get('/api/_users', requireAuth, requireAdmin, (req, res) => {
  res.json({ users: Auth.listUsersSafe(), currentUserId: req.user.id });
});

app.post('/api/_users', requireAuth, requireAdmin, (req, res) => {
  try {
    const u = Auth.addUser(req.body || {});
    res.status(201).json(u);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.put('/api/_users/:id', requireAuth, requireAdmin, (req, res) => {
  try {
    const { password } = req.body || {};
    if (!password) return res.status(400).json({ error: 'Cần cung cấp mật khẩu mới' });
    Auth.changePassword(req.params.id, password);
    res.json({ success: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.delete('/api/_users/:id', requireAuth, requireAdmin, (req, res) => {
  try {
    Auth.deleteUser(req.params.id, req.user.id);
    res.json({ success: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ─── CRUD dynamic theo collection ──────────
// GET công khai (web học cần đọc); POST/PUT/DELETE yêu cầu đăng nhập.
// Hỗ trợ ?lessonId=xxx để lọc nội dung theo bài học (web load từng bài).
app.get('/api/:collection', (req, res, next) => {
  if (!COLLECTIONS.includes(req.params.collection)) return next();
  const lid = req.query.lessonId;
  if (lid) res.json(Store.listByLesson(req.params.collection, lid));
  else res.json(Store.list(req.params.collection));
});

app.get('/api/:collection/:id', (req, res, next) => {
  if (!COLLECTIONS.includes(req.params.collection)) return next();
  const item = Store.get(req.params.collection, req.params.id);
  if (!item) return res.status(404).json({ error: 'Không tìm thấy item' });
  res.json(item);
});

app.post('/api/:collection', requireAuth, (req, res, next) => {
  if (!COLLECTIONS.includes(req.params.collection)) return next();
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    return res.status(400).json({ error: 'Body phải là object JSON' });
  }
  const item = Store.add(req.params.collection, req.body);
  res.status(201).json(item);
});

app.put('/api/:collection/:id', requireAuth, (req, res, next) => {
  if (!COLLECTIONS.includes(req.params.collection)) return next();
  const updated = Store.update(req.params.collection, req.params.id, req.body || {});
  if (!updated) return res.status(404).json({ error: 'Không tìm thấy item để sửa' });
  res.json(updated);
});

app.delete('/api/:collection/:id', requireAuth, (req, res, next) => {
  if (!COLLECTIONS.includes(req.params.collection)) return next();
  const ok = Store.remove(req.params.collection, req.params.id);
  if (!ok) return res.status(404).json({ error: 'Không tìm thấy item để xóa' });
  // Xóa bài học kèm xóa luôn nội dung con (?cascade=1)
  if (req.params.collection === 'lessons' && req.query.cascade === '1') {
    const removed = {};
    LESSON_LINKED.forEach(k => { const n = Store.removeByLesson(k, req.params.id); if (n) removed[k] = n; });
    res.json({ success: true, cascade: removed });
  } else {
    res.json({ success: true });
  }
});

// ─── Import / Reset toàn bộ (cần đăng nhập) ─────────────────
app.post('/api/_import', requireAuth, (req, res) => {
  const ok = Store.replaceAll(req.body || {});
  if (!ok) return res.status(400).json({ error: 'Dữ liệu import không hợp lệ' });
  res.json({ success: true, message: 'Đã import toàn bộ dữ liệu' });
});

app.post('/api/_reset', requireAuth, (req, res) => {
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

// Endpoint nhẹ cho web poll auto-reload: chỉ trả timestamp lần data đổi gần nhất.
// Web so sánh với giá trị cũ → khác thì tự reload. Công khai, không cần token.
app.get('/api/_version', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ version: Store.version(), updatedAt: new Date(Store.version()).toISOString() });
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
  console.log(`     http://localhost:${PORT}/api`);
  // Migrate dữ liệu (meta→lessons, gán id/lessonId) ngay khi boot
  Store.all();
  // Lần đầu: tự tạo admin mặc định nếu chưa có user nào
  Auth.ensureDefaultAdmin();
  console.log('');
});
