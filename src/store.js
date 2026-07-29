/* ============================================
   Mandarin Learning API · Storage Layer
   Lưu dữ liệu vào file JSON, tự seed từ seed.json
   khi file chưa có hoặc rỗng.
   ============================================ */

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const SEED_FILE = path.join(DATA_DIR, 'seed.json');

// Các collection hợp lệ (chống ghi bừa)
// - lessons: bài học cha (tiêu đề + chips). Mỗi bài có id string + num.
// - các collection nội dung (vocab/grammar/dialogs...) đều có field `lessonId`
//   liên kết tới lessons.id, để biết nội dung thuộc bài nào.
const COLLECTIONS = ['lessons', 'vocab', 'warmup', 'dialogs', 'fill', 'sort', 'match', 'mc', 'convo', 'grammar'];

// Field dùng làm id cho mỗi collection
// - vocab dùng 'n' (số thứ tự tự tăng)
// - warmup dùng 'letter' (A, B, C...)
// - lessons / grammar / dialogs / fill / sort / match / mc / convo dùng 'id'
//   (string tự sinh) → CRUD ổn định khi filter theo bài (không lệch index).
//   Trước đây các collection này dùng index-based, giờ chuyển sang id string.
const ID_FIELD = {
  lessons: 'id',
  vocab: 'n',
  warmup: 'letter',
  fill: 'id',
  sort: 'id',
  match: 'id',
  mc: 'id',
  dialogs: 'id',
  convo: 'id',
  grammar: 'id',
};

// Các collection nội dung cần có `lessonId` liên kết bài học
const LESSON_LINKED = ['vocab', 'warmup', 'dialogs', 'fill', 'sort', 'match', 'mc', 'convo', 'grammar'];

// Sinh id string ngắn, đủ duy nhất cho quy mô vài nghìn item
function genId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

let _db = null;

function readSeed() {
  return JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
}

function load() {
  if (_db) return _db;
  try {
    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        _db = parsed;
        migrate(_db);
        return _db;
      }
    }
  } catch (e) {
    console.warn('[store] Không đọc được db.json, dùng seed:', e.message);
  }
  // Seed lần đầu
  _db = readSeed();
  migrate(_db);
  persist();
  return _db;
}

// Migrate dữ liệu cũ → schema mới:
// 1. Đảm bảo mọi collection trong COLLECTIONS tồn tại (mảng).
// 2. meta (schema cũ) → lessons (schema mới): gói meta[0] thành 1 bài học,
//    giữ badge/zh/py/vn/chips, thêm id + num suy đoán từ badge.
// 3. Gán `id` (string) cho mọi item của collection có ID_FIELD='id' mà thiếu.
// 4. Gán `lessonId` mặc định (= id bài đầu) cho item của collection LESSON_LINKED thiếu.
// Idempotent: chạy nhiều lần không đổi dữ liệu đã đúng. Trả về true nếu có thay đổi → persist.
function migrate(db) {
  let changed = false;
  // Đảm bảo đủ collection
  COLLECTIONS.forEach(k => {
    if (!Array.isArray(db[k])) { db[k] = []; changed = true; }
  });
  // meta → lessons
  if (!db.lessons || !db.lessons.length) {
    const legacy = db.meta;
    if (Array.isArray(legacy) && legacy.length && legacy[0] && legacy[0].zh) {
      const m = legacy[0];
      const numMatch = String(m.badge || '').match(/(\d+)/);
      const num = numMatch ? Number(numMatch[1]) : 1;
      db.lessons = [{
        id: m.id || String(num || 1),
        num,
        badge: m.badge || '',
        zh: m.zh || '',
        py: m.py || '',
        vn: m.vn || '',
        chips: Array.isArray(m.chips) ? m.chips : [],
      }];
      changed = true;
      console.log('[store] Migrate meta → lessons:', db.lessons[0].badge || db.lessons[0].zh);
    } else {
      db.lessons = [];
      changed = true;
    }
  }
  // Dọn key 'meta' cũ (đã chuyển sang lessons)
  if ('meta' in db) { delete db.meta; changed = true; }
  const defaultLessonId = db.lessons[0] ? db.lessons[0].id : '1';
  // Gán id + lessonId cho các collection nội dung
  LESSON_LINKED.forEach(k => {
    const arr = db[k];
    if (!Array.isArray(arr)) return;
    arr.forEach(item => {
      if (!item || typeof item !== 'object') return;
      // id string cho collection dùng ID_FIELD='id'
      if (ID_FIELD[k] === 'id' && !item.id) { item.id = genId(); changed = true; }
      // lessonId liên kết bài học
      if (!item.lessonId) { item.lessonId = defaultLessonId; changed = true; }
    });
  });
  // lesson.id/num cho chính collection lessons (phòng thiếu)
  db.lessons.forEach(l => {
    if (!l.id) { l.id = l.num ? String(l.num) : genId(); changed = true; }
    if (l.num == null) {
      const nm = String(l.badge || '').match(/(\d+)/);
      l.num = nm ? Number(nm[1]) : 0; changed = true;
    }
  });
  if (changed) persist();
  return changed;
}

function persist() {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(DB_FILE, JSON.stringify(_db, null, 2));
    // Đánh dấu thời điểm sửa gần nhất (dùng cho web polling auto-reload)
    _lastUpdate = Date.now();
  } catch (e) {
    console.error('[store] Lỗi ghi db.json:', e.message);
  }
}

// Thời điểm data thay đổi gần nhất (epoch ms). Reset = 0 cho đến lần persist đầu.
let _lastUpdate = 0;
// Khởi tạo từ file db.json có sẵn (mtime) khi load
try {
  if (fs.existsSync(DB_FILE)) _lastUpdate = Math.round(fs.statSync(DB_FILE).mtimeMs);
} catch (_) {}

const Store = {
  collections: COLLECTIONS,

  all() {
    return load();
  },

  // Timestamp (epoch ms) lần data đổi gần nhất — web dùng để poll auto-reload
  version() {
    load();
    return _lastUpdate || 0;
  },

  list(key) {
    load();
    return _db[key] || [];
  },

  // Lọc nội dung theo bài học: list('vocab', '12') → vocab có lessonId='12'
  listByLesson(key, lessonId) {
    load();
    const arr = _db[key] || [];
    if (!lessonId) return arr;
    return arr.filter(x => String(x.lessonId) === String(lessonId));
  },

  get(key, id) {
    load();
    const arr = _db[key] || [];
    const fld = ID_FIELD[key];
    if (!fld) return undefined; // không còn index-based
    return arr.find(x => String(x[fld]) === String(id));
  },

  add(key, item) {
    load();
    const arr = _db[key] || (_db[key] = []);
    const fld = ID_FIELD[key];
    if (fld) {
      if (fld === 'n') {
        const max = arr.reduce((m, x) => Math.max(m, Number(x[fld]) || 0), 0);
        item[fld] = max + 1;
      } else if (fld === 'letter') {
        const max = arr.reduce((m, x) => Math.max(m, x[fld] ? x[fld].charCodeAt(0) : 0), 0);
        item[fld] = String.fromCharCode(max + 1);
      } else {
        // id string: tự sinh nếu client không gửi
        if (!item[fld]) item[fld] = genId();
      }
    }
    arr.push(item);
    persist();
    return item;
  },

  update(key, id, patch) {
    load();
    const arr = _db[key] || [];
    const fld = ID_FIELD[key];
    if (!fld) return null;
    const i = arr.findIndex(x => String(x[fld]) === String(id));
    if (i === -1) return null;
    arr[i] = Object.assign({}, arr[i], patch);
    arr[i][fld] = arr[i][fld] || id; // giữ nguyên id (không ghi đè sai)
    persist();
    return arr[i];
  },

  remove(key, id) {
    load();
    const arr = _db[key] || [];
    const fld = ID_FIELD[key];
    if (!fld) return false;
    const i = arr.findIndex(x => String(x[fld]) === String(id));
    if (i === -1) return false;
    arr.splice(i, 1);
    persist();
    return true;
  },

  // Xóa toàn bộ nội dung thuộc một bài học (dùng khi xóa bài)
  removeByLesson(key, lessonId) {
    load();
    const arr = _db[key] || [];
    const before = arr.length;
    _db[key] = arr.filter(x => String(x.lessonId) !== String(lessonId));
    if (_db[key].length !== before) persist();
    return before - _db[key].length;
  },

  remove(key, id) {
    load();
    const arr = _db[key] || [];
    const fld = ID_FIELD[key];
    let i = -1;
    if (fld) i = arr.findIndex(x => String(x[fld]) === String(id));
    else { i = Number(id); if (!Number.isInteger(i) || i < 0 || i >= arr.length) i = -1; }
    if (i === -1) return false;
    arr.splice(i, 1);
    persist();
    return true;
  },

  setAll(key, items) {
    load();
    if (!COLLECTIONS.includes(key)) return false;
    _db[key] = Array.isArray(items) ? items : [];
    persist();
    return true;
  },

  replaceAll(data) {
    if (!data || typeof data !== 'object') return false;
    _db = {};
    COLLECTIONS.forEach(k => { _db[k] = Array.isArray(data[k]) ? data[k] : []; });
    migrate(_db);
    persist();
    return true;
  },

  reset() {
    _db = readSeed();
    migrate(_db);
    persist();
    return _db;
  },
};

module.exports = { Store, COLLECTIONS, ID_FIELD, LESSON_LINKED, genId };
