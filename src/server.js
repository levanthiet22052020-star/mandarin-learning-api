/* ============================================
   Mandarin Learning API · Express Server
   REST API cho admin/web quản lý nội dung HSK.
   Lưu trữ: MongoDB Atlas (data bền vững qua restart).
   ============================================ */

// Load biến môi trường từ .env (local dev). Trên Render tự có env, không cần .env.
// Phải require TRƯỚC các module đọc process.env (store, auth, mongo).
require('dotenv').config();

const express = require('express');
const cors = require('cors');
const path = require('path');
const { Store, COLLECTIONS, LESSON_LINKED } = require('./store');
const { exportJs } = require('./exportJs');
const Auth = require('./auth');
const { initMongo } = require('./mongo');
const { generateLesson } = require('./gemini');
const multer = require('multer');
const { parseFile, FILE_ERROR_PREFIXES } = require('./parseFile');

const app = express();
const PORT = process.env.PORT || 4000;

// ─── Middleware ────────────────────────────
// CORS: nếu set CORS_ORIGINS (comma-separated) thì whitelist, không thì mở * (dev local).
const ALLOWED_ORIGINS = (process.env.CORS_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
app.use(cors(ALLOWED_ORIGINS.length ? {
  origin: (origin, cb) => cb(null, !origin || ALLOWED_ORIGINS.includes(origin) || ALLOWED_ORIGINS.includes('*')),
  credentials: false,
} : {}));
app.use(express.json({ limit: '5mb' }));

// Log mọi request (debug nhẹ)
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()}  ${req.method} ${req.originalUrl}`);
  next();
});

// ─── Auth middleware ───────────────────────
// requireAuth: mọi route ghi (sửa/xóa dữ liệu) phải có session hợp lệ
async function requireAuth(req, res, next) {
  try {
    const header = req.headers['authorization'] || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    const user = token ? await Auth.getUserBySession(token) : null;
    if (!user) {
      return res.status(401).json({ error: 'Chưa đăng nhập hoặc phiên đã hết hạn' });
    }
    req.user = user; // gắn user cho handler dùng
    next();
  } catch (e) {
    next(e);
  }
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
    version: '2.0.0',
    storage: 'mongodb',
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

app.get('/api', async (req, res, next) => {
  try {
    const counts = {};
    for (const k of COLLECTIONS) { counts[k] = await Store.list(k).then(a => a.length); }
    res.json({
      message: 'Mandarin Learning API',
      storage: 'mongodb',
      collections: COLLECTIONS,
      counts,
      updatedAt: new Date().toISOString(),
    });
  } catch (e) { next(e); }
});

// ─── Auth routes (đăng nhập / đăng xuất / me) ───
app.post('/api/_auth/login', async (req, res, next) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ error: 'Thiếu tên đăng nhập hoặc mật khẩu' });
    }
    const user = await Auth.findUser(username);
    if (!user || !Auth.verifyPassword(password, user.passwordHash)) {
      return res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu không đúng' });
    }
    const token = await Auth.createSession(user);
    const { passwordHash, ...safe } = user;
    res.json({ token, user: safe });
  } catch (e) { next(e); }
});

app.post('/api/_auth/logout', async (req, res, next) => {
  try {
    const header = req.headers['authorization'] || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    await Auth.destroySession(token);
    res.json({ success: true });
  } catch (e) { next(e); }
});

app.get('/api/_auth/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

// ─── Quản lý user (chỉ admin) ──────────────
app.get('/api/_users', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    res.json({ users: await Auth.listUsersSafe(), currentUserId: req.user.id });
  } catch (e) { next(e); }
});

app.post('/api/_users', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const u = await Auth.addUser(req.body || {});
    res.status(201).json(u);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.put('/api/_users/:id', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const { password } = req.body || {};
    if (!password) return res.status(400).json({ error: 'Cần cung cấp mật khẩu mới' });
    await Auth.changePassword(req.params.id, password);
    res.json({ success: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.delete('/api/_users/:id', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    await Auth.deleteUser(req.params.id, req.user.id);
    res.json({ success: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ─── CRUD dynamic theo collection ──────────
// GET công khai (web học cần đọc); POST/PUT/DELETE yêu cầu đăng nhập.
// Hỗ trợ ?lessonId=xxx để lọc nội dung theo bài học (web load từng bài).
app.get('/api/:collection', async (req, res, next) => {
  if (!COLLECTIONS.includes(req.params.collection)) return next();
  try {
    const lid = req.query.lessonId;
    if (lid) res.json(await Store.listByLesson(req.params.collection, lid));
    else res.json(await Store.list(req.params.collection));
  } catch (e) { next(e); }
});

app.get('/api/:collection/:id', async (req, res, next) => {
  if (!COLLECTIONS.includes(req.params.collection)) return next();
  try {
    const item = await Store.get(req.params.collection, req.params.id);
    if (!item) return res.status(404).json({ error: 'Không tìm thấy item' });
    res.json(item);
  } catch (e) { next(e); }
});

app.post('/api/:collection', requireAuth, async (req, res, next) => {
  if (!COLLECTIONS.includes(req.params.collection)) return next();
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'Body phải là object JSON' });
    }
    const item = await Store.add(req.params.collection, req.body);
    res.status(201).json(item);
  } catch (e) { next(e); }
});

app.put('/api/:collection/:id', requireAuth, async (req, res, next) => {
  if (!COLLECTIONS.includes(req.params.collection)) return next();
  try {
    const updated = await Store.update(req.params.collection, req.params.id, req.body || {});
    if (!updated) return res.status(404).json({ error: 'Không tìm thấy item để sửa' });
    res.json(updated);
  } catch (e) { next(e); }
});

app.delete('/api/:collection/:id', requireAuth, async (req, res, next) => {
  if (!COLLECTIONS.includes(req.params.collection)) return next();
  try {
    const ok = await Store.remove(req.params.collection, req.params.id);
    if (!ok) return res.status(404).json({ error: 'Không tìm thấy item để xóa' });
    // Xóa bài học kèm xóa luôn nội dung con (?cascade=1)
    if (req.params.collection === 'lessons' && req.query.cascade === '1') {
      const removed = {};
      for (const k of LESSON_LINKED) {
        const n = await Store.removeByLesson(k, req.params.id);
        if (n) removed[k] = n;
      }
      res.json({ success: true, cascade: removed });
    } else {
      res.json({ success: true });
    }
  } catch (e) { next(e); }
});

// ─── Import / Reset toàn bộ (cần đăng nhập) ─────────────────
app.post('/api/_import', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const ok = await Store.replaceAll(req.body || {});
    if (!ok) return res.status(400).json({ error: 'Dữ liệu import không hợp lệ' });
    res.json({ success: true, message: 'Đã import toàn bộ dữ liệu' });
  } catch (e) { next(e); }
});

app.post('/api/_reset', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const data = await Store.reset();
    res.json({ success: true, message: 'Đã reset về seed mặc định', counts: Object.fromEntries(COLLECTIONS.map(k => [k, data[k].length])) });
  } catch (e) { next(e); }
});

// ─── AI sinh bài học (Gemini) ─────────────────
// Yêu cầu admin: tránh burn quota, key GEMINI_API_KEY chỉ tồn tại server-side.
// Body: { sourceText?, topic?, level? }  → trả về object lesson đầy đủ 9 phần.
app.post('/api/admin/generate-lesson', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const { sourceText, topic, level } = req.body || {};
    if (!sourceText && !topic) {
      return res.status(400).json({ error: 'Cần sourceText hoặc topic' });
    }
    const lesson = await generateLesson({ sourceText, topic, level });
    res.json(lesson);
  } catch (e) {
    console.error('[gemini] error:', e.message);
    res.status(e.status || 502).json({ error: 'Gemini sinh thất bại', detail: e.message });
  }
});

// ─── AI sinh bài học (Gemini) — UPLOAD FILE ─────────────────
// Nhận multipart/form-data: field 'file' (PDF/Word/TXT) + 'topic' + 'level' tùy chọn.
// Luồng:
//   1) parseFile → text thuần (cho PDF text, Word .docx, TXT).
//   2) Nếu PDF không có text (scan ảnh) → fallback Gemini Vision: gửi nguyên PDF base64
//      cho Gemini OCR rồi trích xuất trong 1 call.
// multer memory storage: file nằm trong RAM, không lưu disk.
const aiUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
});
app.post('/api/admin/generate-lesson-upload', requireAuth, requireAdmin, aiUpload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Thiếu file upload' });
    const topic = (req.body && req.body.topic) || '';
    const level = (req.body && req.body.level) || '';
    const { buffer, mimetype, originalname } = req.file;

    let lesson;
    const sourceInfo = { filename: originalname };

    try {
      // 1) Thử parse text trước (nhanh, rẻ — cho PDF có text/Word/TXT)
      const { text: sourceText, pages } = await parseFile(buffer, mimetype, originalname);
      sourceInfo.pages = pages;
      sourceInfo.chars = sourceText.length;
      sourceInfo.method = 'text-extract';
      // 2a) Text path: gọi generateLesson như cũ
      lesson = await generateLesson({ sourceText, topic, level });
    } catch (parseErr) {
      // 2b) Nếu PDF không có text (scan ảnh) → fallback Gemini Vision
      const isScanPdf = mimetype === 'application/pdf' && parseErr.message.startsWith('PDF không có text');
      if (!isScanPdf) throw parseErr; // lỗi khác (doc cũ, định dạng sai) → ném tiếp ra ngoài

      // Gửi nguyên PDF buffer (base64) cho Gemini Vision để OCR + trích xuất trong 1 call
      console.log('[gemini-upload] PDF scan detected, fallback to Gemini Vision:', originalname);
      sourceInfo.method = 'gemini-vision';
      sourceInfo.chars = 0;
      lesson = await generateLesson({
        topic, level,
        filePart: { mimeType: 'application/pdf', data: buffer.toString('base64') },
      });
    }

    // 3) Đính kèm metadata nguồn file cho admin dễ debug (không ảnh hưởng schema)
    res.json(Object.assign({}, lesson, { _source: sourceInfo }));
  } catch (e) {
    console.error('[gemini-upload] error:', e.message);
    // Lỗi định dạng/parse file → 400; lỗi Gemini/network → 502
    const isFileError = FILE_ERROR_PREFIXES.some(p => e.message.startsWith(p));
    res.status(e.status || (isFileError ? 400 : 502))
       .json({ error: isFileError ? 'File lỗi' : 'Gemini sinh thất bại', detail: e.message });
  }
});

// ─── Export data.js ─────────────────────────
// Cấu trúc trả về giống /js/data.js để web học load thẳng
app.get('/api/_export/data.js', async (req, res, next) => {
  try {
    res.set('Content-Type', 'application/javascript; charset=utf-8');
    res.set('Cache-Control', 'no-store');
    res.send(exportJs(await Store.all()));
  } catch (e) { next(e); }
});

// Endpoint trả JSON cho web fetch (gọn hơn parse data.js)
app.get('/api/_export/all', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await Store.all());
  } catch (e) { next(e); }
});

// Endpoint nhẹ cho web poll auto-reload: chỉ trả timestamp lần data đổi gần nhất.
// Web so sánh với giá trị cũ → khác thì tự reload. Công khai, không cần token.
app.get('/api/_version', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    const v = await Store.version();
    res.json({ version: v, updatedAt: new Date(v).toISOString() });
  } catch (e) { next(e); }
});

// ─── 404 ────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: 'Không tìm thấy endpoint', path: req.originalUrl });
});

// ─── Error handler ──────────────────────────
app.use((err, req, res, next) => {
  // multer lỗi file quá lớn → trả 400 JSON rõ ràng (thay vì HTML 500 mặc định)
  if (err && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ error: 'File quá lớn', detail: 'Tối đa 10MB' });
  }
  // multer lỗi khác (sai mime, unexpected field) → 400
  if (err && err.name === 'MulterError') {
    return res.status(400).json({ error: 'Upload lỗi', detail: err.message });
  }
  console.error('[ERROR]', err);
  res.status(500).json({ error: 'Lỗi server', detail: err.message });
});

// ─── Boot ───────────────────────────────────
async function boot() {
  // 1. Kết nối MongoDB
  await initMongo();
  // 2. Khởi tạo store (tạo index + seed tự động nếu DB rỗng)
  await Store.init();
  // 3. Seed admin mặc định nếu chưa có user nào
  await Auth.ensureDefaultAdmin();
  // 4. Lắng nghe
  app.listen(PORT, () => {
    console.log(`\n  🚀 Mandarin Learning API chạy tại:`);
    console.log(`     http://localhost:${PORT}`);
    console.log(`     http://localhost:${PORT}/api`);
    console.log('');
  });
}

boot().catch(err => {
  console.error('\n❌ Không khởi động được server:');
  console.error('   ', err.message);
  console.error('\n   👉 Kiểm tra lại MONGODB_URI trong file .env (local) hoặc dashboard Render.\n');
  process.exit(1);
});
