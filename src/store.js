/* ============================================
   Mandarin Learning API · Storage Layer (MongoDB)
   Mỗi collection nội dung (lessons/vocab/warmup...)
   → 1 Mongo collection riêng. Data bền vững qua
   restart/redeploy (không bị reset như file JSON
   trên Render free ephemeral disk).

   ID logic giữ y hệt bản JSON file cũ:
   - vocab dùng 'n' (số thứ tự tự tăng)
   - warmup dùng 'letter' (A, B, C...)
   - lessons / grammar / dialogs / fill / sort / match / mc / convo dùng 'id'
     (string tự sinh) → CRUD ổn định khi filter theo bài.
   Không dùng _id Mongo làm id logic; strip _id khi trả về
   để JSON export khớp định dạng web cũ.
   ============================================ */

const fs = require('fs');
const path = require('path');
const { getDb } = require('./mongo');

const SEED_FILE = path.join(__dirname, '..', 'data', 'seed.json');

// Các collection hợp lệ (chống ghi bừa)
// - lessons: bài học cha (tiêu đề + chips). Mỗi bài có id string + num.
// - các collection nội dung (vocab/grammar/dialogs...) đều có field `lessonId`
//   liên kết tới lessons.id, để biết nội dung thuộc bài nào.
const COLLECTIONS = ['lessons', 'vocab', 'warmup', 'dialogs', 'fill', 'sort', 'match', 'mc', 'convo', 'grammar'];

// Field dùng làm id cho mỗi collection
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

// Collection meta dùng lưu timestamp lần data đổi gần nhất (cho /api/_version)
const META_COLL = 'meta';
const META_VERSION_ID = 'lastUpdate';

// Sinh id string ngắn, đủ duy nhất cho quy mô vài nghìn item
function genId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

let _initialized = false;

/* ─── Projection: bỏ _id Mongo khi trả về ─── */
const NO_ID = { projection: { _id: 0 } };

function readSeed() {
  return JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
}

/** Trả collection Mongo theo tên (phải gọi initStore() trước). */
function coll(name) {
  return getDb().collection(name);
}

/**
 * Dựng query lọc theo id của collection.
 * Vấn đề: ID từ URL luôn là string ("1"), nhưng field trong Mongo có thể là
 * number (vocab.n) hoặc string (lessons.id). Dùng $in với cả string + number
 * để match được cả 2 trường hợp (an toàn khi type không khớp).
 */
function idQuery(key, id) {
  const fld = ID_FIELD[key];
  if (!fld) return null;
  const num = Number(id);
  // Nếu là số hợp lệ → thử cả string và number; không → chỉ string
  const values = Number.isFinite(num) && String(num) === String(id)
    ? [id, num]
    : [id];
  return { [fld]: { $in: values } };
}

/**
 * Migrate dữ liệu cũ → schema mới (idempotent, chạy trên object JS thuần):
 * 1. Đảm bảo mọi collection trong COLLECTIONS tồn tại (mảng).
 * 2. meta (schema cũ) → lessons (schema mới): gói meta[0] thành 1 bài học,
 *    giữ badge/zh/py/vn/chips, thêm id + num suy đoán từ badge.
 * 3. Gán `id` (string) cho mọi item của collection có ID_FIELD='id' mà thiếu.
 * 4. Gán `lessonId` mặc định (= id bài đầu) cho item của collection LESSON_LINKED thiếu.
 * Idempotent: chạy nhiều lần không đổi dữ liệu đã đúng. Trả về true nếu có thay đổi.
 */
function migrateDoc(db) {
  let changed = false;
  COLLECTIONS.forEach(k => {
    if (!Array.isArray(db[k])) { db[k] = []; changed = true; }
  });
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
  if ('meta' in db) { delete db.meta; changed = true; }
  const defaultLessonId = db.lessons[0] ? db.lessons[0].id : '1';
  LESSON_LINKED.forEach(k => {
    const arr = db[k];
    if (!Array.isArray(arr)) return;
    arr.forEach(item => {
      if (!item || typeof item !== 'object') return;
      if (ID_FIELD[k] === 'id' && !item.id) { item.id = genId(); changed = true; }
      if (!item.lessonId) { item.lessonId = defaultLessonId; changed = true; }
    });
  });
  db.lessons.forEach(l => {
    if (!l.id) { l.id = l.num ? String(l.num) : genId(); changed = true; }
    if (l.num == null) {
      const nm = String(l.badge || '').match(/(\d+)/);
      l.num = nm ? Number(nm[1]) : 0; changed = true;
    }
  });
  return changed;
}

/** Đọc timestamp lần data đổi gần nhất (epoch ms). */
async function readVersion() {
  const doc = await coll(META_COLL).findOne({ _id: META_VERSION_ID });
  return doc ? (doc.ts || 0) : 0;
}

/** Cập nhật timestamp lần data đổi gần nhất = hiện tại. */
async function bumpVersion() {
  const now = Date.now();
  await coll(META_COLL).updateOne(
    { _id: META_VERSION_ID },
    { $set: { ts: now } },
    { upsert: true }
  );
  return now;
}

/**
 * Khởi tạo store: tạo index + seed tự động nếu DB rỗng.
 * Idempotent — gọi nhiều lần chỉ init 1 lần.
 */
async function initStore() {
  if (_initialized) return;
  _initialized = true;

  // Index cho collection dùng 'id' (unique → chống trùng id logic)
  for (const k of COLLECTIONS) {
    if (ID_FIELD[k] === 'id') {
      await coll(k).createIndex({ id: 1 }, { unique: true });
    }
  }
  // Index lessonId cho các collection nội dung (filter theo bài)
  for (const k of LESSON_LINKED) {
    await coll(k).createIndex({ lessonId: 1 });
  }

  // Seed nếu lessons rỗng (DB mới / lần đầu chạy)
  const lessonsCount = await coll('lessons').countDocuments();
  if (lessonsCount === 0) {
    console.log('[store] DB rỗng → seed từ seed.json...');
    const seed = readSeed();
    migrateDoc(seed); // đảm bảo schema đúng trước khi insert
    for (const k of COLLECTIONS) {
      const arr = Array.isArray(seed[k]) ? seed[k] : [];
      if (arr.length) {
        // clone để Mongo không thêm _id vào object gốc
        await coll(k).insertMany(arr.map(item => ({ ...item })));
        console.log(`[store]   - ${k}: ${arr.length} items`);
      }
    }
    await bumpVersion();
    console.log('[store] Seed xong.');
  } else {
    // Đã có data → chạy pass migrate nhẹ: gán id/lessonId cho doc thiếu (nếu có)
    await migrateExisting();
  }
}

/** Pass migrate nhẹ trên data đã có: gán id/lessonId cho doc thiếu. */
async function migrateExisting() {
  const lessons = await coll('lessons').find({}, NO_ID).toArray();
  if (!lessons.length) return;
  const defaultLessonId = lessons[0].id;
  let touched = false;

  for (const k of LESSON_LINKED) {
    const docs = await coll(k).find({}, { projection: { _id: 1, id: 1, lessonId: 1 } }).toArray();
    for (const d of docs) {
      const set = {};
      if (ID_FIELD[k] === 'id' && !d.id) set.id = genId();
      if (!d.lessonId) set.lessonId = defaultLessonId;
      if (Object.keys(set).length) {
        await coll(k).updateOne({ _id: d._id }, { $set: set });
        touched = true;
      }
    }
  }
  if (touched) {
    await bumpVersion();
    console.log('[store] Đã migrate (gán id/lessonId) cho doc thiếu.');
  }
}

const Store = {
  collections: COLLECTIONS,

  /** Khởi tạo (gọi 1 lần lúc boot). */
  async init() {
    await initStore();
  },

  /** Export toàn bộ DB thành object { lessons:[...], vocab:[...], ... } (bỏ _id). */
  async all() {
    const out = {};
    for (const k of COLLECTIONS) {
      out[k] = await coll(k).find({}, NO_ID).toArray();
    }
    return out;
  },

  /** Timestamp (epoch ms) lần data đổi gần nhất — web dùng poll auto-reload. */
  async version() {
    return await readVersion();
  },

  async list(key) {
    return await coll(key).find({}, NO_ID).toArray();
  },

  // Lọc nội dung theo bài học: list('vocab', '12') → vocab có lessonId='12'
  async listByLesson(key, lessonId) {
    if (!lessonId) return await coll(key).find({}, NO_ID).toArray();
    const num = Number(lessonId);
    // Bắt cả lessonId dạng string ("12") và number (12) để an toàn
    const q = Number.isFinite(num) && String(num) === String(lessonId)
      ? { lessonId: { $in: [String(lessonId), num] } }
      : { lessonId: String(lessonId) };
    return await coll(key).find(q, NO_ID).toArray();
  },

  async get(key, id) {
    const q = idQuery(key, id);
    if (!q) return null;
    return await coll(key).findOne(q, NO_ID);
  },

  async add(key, item) {
    const fld = ID_FIELD[key];
    const doc = { ...item };
    if (fld) {
      const arr = await coll(key).find({}, { projection: { [fld]: 1 } }).toArray();
      if (fld === 'n') {
        const max = arr.reduce((m, x) => Math.max(m, Number(x[fld]) || 0), 0);
        doc[fld] = max + 1;
      } else if (fld === 'letter') {
        const max = arr.reduce((m, x) => Math.max(m, x[fld] ? x[fld].charCodeAt(0) : 0), 0);
        doc[fld] = String.fromCharCode(max + 1);
      } else {
        // id string: tự sinh nếu client không gửi
        if (!doc[fld]) doc[fld] = genId();
      }
    }
    await coll(key).insertOne(doc);
    await bumpVersion();
    // strip _id trước khi trả (giữ contract cũ)
    const { _id, ...safe } = doc;
    return safe;
  },

  async update(key, id, patch) {
    const q = idQuery(key, id);
    if (!q) return null;
    const fld = ID_FIELD[key];
    // KHÔNG cho patch ghi đè id (tránh sai type / mất id)
    const merged = { ...patch };
    delete merged[fld];
    const res = await coll(key).updateOne(q, { $set: merged });
    if (res.matchedCount === 0) return null;
    await bumpVersion();
    return await coll(key).findOne(q, NO_ID);
  },

  async remove(key, id) {
    const q = idQuery(key, id);
    if (!q) return false;
    const res = await coll(key).deleteOne(q);
    if (res.deletedCount > 0) {
      await bumpVersion();
      return true;
    }
    return false;
  },

  // Xóa toàn bộ nội dung thuộc một bài học (dùng khi xóa bài)
  async removeByLesson(key, lessonId) {
    const res = await coll(key).deleteMany({ lessonId: String(lessonId) });
    if (res.deletedCount > 0) await bumpVersion();
    return res.deletedCount;
  },

  async setAll(key, items) {
    if (!COLLECTIONS.includes(key)) return false;
    await coll(key).deleteMany({});
    const arr = Array.isArray(items) ? items : [];
    if (arr.length) await coll(key).insertMany(arr.map(i => ({ ...i })));
    await bumpVersion();
    return true;
  },

  async replaceAll(data) {
    if (!data || typeof data !== 'object') return false;
    migrateDoc(data); // chuẩn hóa schema (meta→lessons, gán id/lessonId)
    for (const k of COLLECTIONS) {
      await coll(k).deleteMany({});
      const arr = Array.isArray(data[k]) ? data[k] : [];
      if (arr.length) await coll(k).insertMany(arr.map(i => ({ ...i })));
    }
    await bumpVersion();
    return true;
  },

  async reset() {
    const seed = readSeed();
    migrateDoc(seed);
    for (const k of COLLECTIONS) {
      await coll(k).deleteMany({});
      const arr = Array.isArray(seed[k]) ? seed[k] : [];
      if (arr.length) await coll(k).insertMany(arr.map(i => ({ ...i })));
    }
    await bumpVersion();
    return await Store.all();
  },
};

module.exports = { Store, COLLECTIONS, ID_FIELD, LESSON_LINKED, genId, initStore };
