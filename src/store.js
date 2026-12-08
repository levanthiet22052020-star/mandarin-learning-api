/* ============================================
   Mandarin Learning API · Storage Layer (Supabase)
   Dữ liệu nằm trên 3 bảng Postgres của Supabase:
   - lessons          → bài học cha (num, hsk_level, title_*, chips, status, visibility)
   - lesson_vocab     → từ vựng (cột thật + extra_examples jsonb)
   - lesson_exercises → 8 loại nội dung còn lại (kind enum + payload jsonb)

   Map giữ nguyên "10 collection" của API cũ (lessons/vocab/
   warmup/dialogs/fill/sort/match/mc/convo/grammar) để không
   vỡ route cũ và format export data.js. Mapping đối xứng với
   mandarin-learning-admin/js/supabase-store.js.

   ID logic thay đổi so với bản Mongo:
   - id thật là uuid của Postgres (lessons.id, lesson_vocab.id,
     lesson_exercises.id) — trả về trong field `id`.
   - vocab vẫn trả `n` (số thứ tự trong bài), warmup vẫn trả
     `letter` trong payload; get() chấp nhận cả uuid lẫn n/letter.
   ============================================ */

const fs = require('fs');
const path = require('path');
const { getClient } = require('./supabase');

const SEED_FILE = path.join(__dirname, '..', 'data', 'seed.json');

// Các collection hợp lệ (chống ghi bừa) — như bản cũ
// - lessons: bài học cha. - còn lại: nội dung có `lessonId` liên kết bài.
const COLLECTIONS = ['lessons', 'vocab', 'warmup', 'dialogs', 'fill', 'sort', 'match', 'mc', 'convo', 'grammar'];

// Field dùng làm id "logic" cho mỗi collection (bản cũ).
// Trên Supabase id thật là uuid; ID_FIELD chỉ còn ý nghĩa fallback lookup
// (vocab: n, warmup: letter trong payload) và cho migrateDoc.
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

// key collection → kind trong lesson_exercises ('vocab' xử lý riêng theo cột thật)
const KIND_OF = {
  warmup: 'warmup', dialogs: 'dialog', fill: 'fill', sort: 'sort',
  match: 'match', mc: 'mc', convo: 'convo', grammar: 'grammar',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// uuid "rỗng" làm mệnh đề NOT-EQUAL khi xoá cả bảng (PostgREST chặn delete không filter)
const EMPTY_UUID = '00000000-0000-0000-0000-000000000000';

// Sinh id string ngắn (cho migrateDoc/import legacy khi item thiếu id tương quan)
function genId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

let _initialized = false;
let _defaultOwner = null; // { ownerId, centerId } — resolve lười từ OWNER_EMAIL

function readSeed() {
  return JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
}

/* ─── Row ↔ item mappers (đối xứng với admin supabase-store.js) ─── */

function lessonRowToItem(r) {
  return {
    id: r.id,
    num: r.num,
    badge: 'Bài ' + r.num,
    zh: r.title_zh || '',
    py: r.title_py || '',
    vn: r.title_vn || '',
    chips: Array.isArray(r.chips) ? r.chips : [],
    hsk_level: r.hsk_level != null ? r.hsk_level : 1,
    status: r.status || 'draft',
    visibility: r.visibility || 'private',
    owner_id: r.owner_id,
    center_id: r.center_id,
    updated_at: r.updated_at,
  };
}

function lessonItemToRow(item, owner) {
  let num = item.num;
  if (num == null && item.badge) { const m = String(item.badge).match(/(\d+)/); num = m ? Number(m[1]) : null; }
  return {
    owner_id: owner.ownerId,
    center_id: owner.centerId,
    num: num != null ? Number(num) : null,
    hsk_level: item.hsk_level != null ? Number(item.hsk_level) : (item.hsk != null ? Number(item.hsk) : 1),
    title_zh: item.zh || '',
    title_py: item.py || '',
    title_vn: item.vn || '',
    chips: Array.isArray(item.chips) ? item.chips : [],
    status: item.status || 'draft',
    visibility: item.visibility || 'private',
  };
}

function vocabRowToItem(r) {
  const examples = [];
  if (r.example_hanzi || r.example_pinyin || r.example_vn) {
    examples.push({ zh: r.example_hanzi || '', py: r.example_pinyin || '', vn: r.example_vn || '' });
  }
  (r.extra_examples || []).forEach((e) => { if (e && (e.zh || e.py || e.vn)) examples.push(e); });
  return {
    id: r.id, n: r.n, zh: r.hanzi, py: r.pinyin, pos: r.pos, vn: r.meaning_vn,
    em: r.emoji, lesson: r.group_no,
    ex_zh: r.example_hanzi || '', ex_py: r.example_pinyin || '', ex_vn: r.example_vn || '',
    examples,
    lessonId: r.lesson_id,
  };
}

function itemToVocabRow(item, lessonId, n) {
  const examples = Array.isArray(item.examples) && item.examples.length
    ? item.examples
    : (item.ex_zh || item.ex_py || item.ex_vn
      ? [{ zh: item.ex_zh || '', py: item.ex_py || '', vn: item.ex_vn || '' }]
      : []);
  const first = examples[0] || {};
  return {
    lesson_id: lessonId,
    n: n != null ? n : (item.n != null ? Number(item.n) : 0),
    hanzi: item.zh || '',
    pinyin: item.py || '',
    pos: item.pos || '',
    meaning_vn: item.vn || '',
    emoji: item.em || '',
    group_no: item.lesson != null ? Number(item.lesson) : 1,
    example_hanzi: first.zh || '',
    example_pinyin: first.py || '',
    example_vn: first.vn || '',
    extra_examples: examples.slice(1),
  };
}

function exerciseRowToItem(r) {
  return Object.assign({ id: r.id, n: (r.position || 0) + 1, lessonId: r.lesson_id }, r.payload || {});
}

// payload = item trừ các field hệ thống (giống payloadOf bên admin)
function payloadOf(item) {
  const p = Object.assign({}, item);
  delete p.id; delete p.n; delete p.lessonId;
  return p;
}

/* ─── Default owner (cho insert lessons qua service_role) ─── */

/**
 * lessons có owner_id + center_id NOT NULL — khi ghi qua service_role
 * cần biết "đại diện" của ai. Dùng user OWNER_EMAIL + personal center
 * (tạo sẵn bởi trigger handle_new_user lúc đăng ký).
 */
async function defaultOwner() {
  if (_defaultOwner) return _defaultOwner;
  const email = (process.env.OWNER_EMAIL || '').trim();
  if (!email) {
    throw new Error('Thiếu OWNER_EMAIL — cần để gán owner cho bài học khi ghi qua API.');
  }
  const sb = getClient();
  const { data: users, error } = await sb.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (error) throw new Error('Không đọc được danh sách user Supabase: ' + error.message);
  const u = (users.users || []).find((x) => (x.email || '').toLowerCase() === email.toLowerCase());
  if (!u) throw new Error('OWNER_EMAIL "' + email + '" chưa đăng ký trên Supabase.');
  const { data: center, error: cErr } = await sb.from('centers')
    .select('id').eq('owner_id', u.id).eq('kind', 'personal').limit(1).maybeSingle();
  if (cErr) throw new Error(cErr.message);
  if (!center) throw new Error('Không tìm thấy personal center của ' + email + '.');
  _defaultOwner = { ownerId: u.id, centerId: center.id };
  return _defaultOwner;
}

/* ─── Queries gốc ─── */

async function selectLessons(lessonId) {
  let q = getClient().from('lessons').select('*').order('num', { ascending: true });
  if (lessonId) q = q.eq('id', lessonId);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data || [];
}

async function selectVocab(lessonId) {
  let q = getClient().from('lesson_vocab').select('*').order('n', { ascending: true });
  if (lessonId) q = q.eq('lesson_id', lessonId);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data || [];
}

async function selectExercises(kind, lessonId) {
  let q = getClient().from('lesson_exercises').select('*').order('position', { ascending: true });
  if (kind) q = q.eq('kind', kind);
  if (lessonId) q = q.eq('lesson_id', lessonId);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data || [];
}

/**
 * Tìm 1 row của collection theo id: uuid trực tiếp, hoặc fallback
 * theo ID_FIELD cũ (vocab: n; warmup: payload->>letter).
 * Trả row hoặc null.
 */
async function findRow(key, id) {
  const sb = getClient();
  const str = String(id);

  if (key === 'vocab') {
    if (UUID_RE.test(str)) {
      const { data } = await sb.from('lesson_vocab').select('*').eq('id', str).limit(1).maybeSingle();
      if (data) return data;
    }
    const num = Number(str);
    if (!Number.isFinite(num)) return null;
    const { data } = await sb.from('lesson_vocab').select('*').eq('n', num).order('created_at').limit(1).maybeSingle();
    return data || null;
  }

  if (key === 'lessons') {
    if (!UUID_RE.test(str)) return null;
    const { data } = await sb.from('lessons').select('*').eq('id', str).limit(1).maybeSingle();
    return data || null;
  }

  // lesson_exercises
  const kind = KIND_OF[key];
  if (!kind) return null;
  if (UUID_RE.test(str)) {
    const { data } = await sb.from('lesson_exercises').select('*').eq('id', str).limit(1).maybeSingle();
    if (data) return data;
  }
  if (ID_FIELD[key] === 'letter') {
    // warmup: letter nằm trong payload
    const { data } = await sb.from('lesson_exercises')
      .select('*').eq('kind', kind).eq('payload->>letter', str).limit(1).maybeSingle();
    if (data) return data;
  }
  return null;
}

/* ─── Migrate legacy (meta → lessons, gán id/lessonId) — chạy trên object JS thuần ─── */

/**
 * Giữ hành vi cũ cho replaceAll/reset từ data của bản Mongo:
 * 1. meta (schema cũ) → lessons; 2. gán id/lessonId thiếu.
 * Id ở đây chỉ là key tương quan khi map lessonId cũ → uuid mới.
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

/** Xoá sạch dữ liệu nội dung (con trước — cha sau, đúng thứ tự FK). */
async function wipeAll() {
  const sb = getClient();
  await sb.from('lesson_exercises').delete().neq('id', EMPTY_UUID);
  await sb.from('lesson_vocab').delete().neq('id', EMPTY_UUID);
  await sb.from('lessons').delete().neq('id', EMPTY_UUID);
}

/**
 * Import 1 object data (shape 10 collection) vào Supabase.
 * lessonId string cũ được map sang uuid mới qua idMap.
 */
async function importData(db) {
  const owner = await defaultOwner();
  const idMap = {}; // lessonId cũ → uuid mới
  let firstUuid = null;

  for (const l of (db.lessons || [])) {
    const { data, error } = await getClient().from('lessons')
      .insert(lessonItemToRow(l, owner)).select().single();
    if (error) throw new Error('Insert lesson "' + (l.badge || l.zh || '?') + '": ' + error.message);
    if (!firstUuid) firstUuid = data.id;
    idMap[String(l.id)] = data.id;
    console.log(`[store]   - lessons: Bài ${data.num}`);
  }

  const resolveLesson = (lid) => idMap[String(lid)] || (lid && UUID_RE.test(String(lid)) ? String(lid) : firstUuid);
  let counts = {};

  // vocab
  const vocab = Array.isArray(db.vocab) ? db.vocab : [];
  for (const v of vocab) {
    const lid = resolveLesson(v.lessonId);
    if (!lid) continue;
    const { error } = await getClient().from('lesson_vocab').insert(itemToVocabRow(v, lid, v.n));
    if (error) throw new Error('Insert vocab "' + (v.zh || '?') + '": ' + error.message);
  }
  counts.vocab = vocab.length;

  // 8 loại exercises (position = index trong mảng của từng kind)
  for (const key of LESSON_LINKED) {
    if (key === 'vocab') continue;
    const arr = Array.isArray(db[key]) ? db[key] : [];
    for (let i = 0; i < arr.length; i++) {
      const item = arr[i];
      const lid = resolveLesson(item.lessonId);
      if (!lid) continue;
      const { error } = await getClient().from('lesson_exercises')
        .insert({ lesson_id: lid, kind: KIND_OF[key], position: i, payload: payloadOf(item) });
      if (error) throw new Error(`Insert ${key}[${i}]: ` + error.message);
    }
    counts[key] = arr.length;
  }
  return counts;
}

/* ─── Store ─── */

const Store = {
  collections: COLLECTIONS,

  /** Khởi tạo (gọi 1 lần lúc boot): validate cấu hình, không seed tự động. */
  async init() {
    if (_initialized) return;
    getClient();
    const lessons = await selectLessons();
    _initialized = true;
    console.log(`[store] Supabase sẵn sàng — ${lessons.length} bài học hiện có.`);
  },

  /** Export toàn bộ DB thành object { lessons:[...], vocab:[...], ... } */
  async all() {
    const [lessonRows, vocabRows, exRows] = await Promise.all([
      selectLessons(), selectVocab(), selectExercises(),
    ]);
    const out = {};
    COLLECTIONS.forEach(k => { out[k] = []; });
    out.lessons = lessonRows.map(lessonRowToItem);
    out.vocab = vocabRows.map(vocabRowToItem);
    exRows.forEach((r) => {
      const key = Object.keys(KIND_OF).find((k) => KIND_OF[k] === r.kind);
      if (key && r.payload) out[key].push(exerciseRowToItem(r));
    });
    return out;
  },

  /** Timestamp (epoch ms) lần data đổi gần nhất — web dùng poll auto-reload. */
  async version() {
    const sb = getClient();
    const max = async (table, col) => {
      const { data } = await sb.from(table).select(col).order(col, { ascending: false }).limit(1);
      const v = data && data[0] && data[0][col];
      const t = v ? Date.parse(v) : 0;
      return Number.isFinite(t) ? t : 0;
    };
    const vals = await Promise.all([
      max('lessons', 'updated_at'),
      max('lesson_vocab', 'created_at'),
      max('lesson_exercises', 'created_at'),
    ]);
    return Math.max(0, ...vals);
  },

  async list(key) {
    if (key === 'lessons') return (await selectLessons()).map(lessonRowToItem);
    if (key === 'vocab') return (await selectVocab()).map(vocabRowToItem);
    const kind = KIND_OF[key];
    if (!kind) return [];
    return (await selectExercises(kind)).map(exerciseRowToItem);
  },

  // Lọc nội dung theo bài học: listByLesson('vocab', uuid) → vocab của bài đó
  async listByLesson(key, lessonId) {
    if (!lessonId) return await Store.list(key);
    if (key === 'lessons') return (await selectLessons(lessonId)).map(lessonRowToItem);
    if (key === 'vocab') return (await selectVocab(lessonId)).map(vocabRowToItem);
    const kind = KIND_OF[key];
    if (!kind) return [];
    return (await selectExercises(kind, lessonId)).map(exerciseRowToItem);
  },

  async get(key, id) {
    const row = await findRow(key, id);
    if (!row) return null;
    if (key === 'lessons') return lessonRowToItem(row);
    if (key === 'vocab') return vocabRowToItem(row);
    return exerciseRowToItem(row);
  },

  async add(key, item) {
    const sb = getClient();
    const doc = { ...item };

    if (key === 'lessons') {
      const owner = await defaultOwner();
      const { data, error } = await sb.from('lessons').insert(lessonItemToRow(doc, owner)).select().single();
      if (error) throw new Error(error.message);
      return lessonRowToItem(data);
    }

    if (key === 'vocab') {
      const lid = doc.lessonId;
      if (!lid) throw new Error('vocab cần lessonId (uuid của bài học)');
      // n = max trong bài + 1 (giống _nextN bên admin)
      const { data: rows } = await sb.from('lesson_vocab').select('n').eq('lesson_id', lid);
      const maxN = (rows || []).reduce((m, x) => Math.max(m, Number(x.n) || 0), 0);
      const { data, error } = await sb.from('lesson_vocab')
        .insert(itemToVocabRow(doc, lid, maxN + 1)).select().single();
      if (error) throw new Error(error.message);
      return vocabRowToItem(data);
    }

    const kind = KIND_OF[key];
    if (!kind) throw new Error('Collection không rõ: ' + key);
    const lid = doc.lessonId;
    if (!lid) throw new Error(key + ' cần lessonId (uuid của bài học)');
    // position = max trong (bài, kind) + 1
    const { data: rows } = await sb.from('lesson_exercises')
      .select('position').eq('lesson_id', lid).eq('kind', kind);
    const maxPos = (rows || []).reduce((m, x) => Math.max(m, Number(x.position) || 0), -1);
    const { data, error } = await sb.from('lesson_exercises')
      .insert({ lesson_id: lid, kind, position: maxPos + 1, payload: payloadOf(doc) })
      .select().single();
    if (error) throw new Error(error.message);
    return exerciseRowToItem(data);
  },

  async update(key, id, patch) {
    const sb = getClient();
    const row = await findRow(key, id);
    if (!row) return null;
    const merged = { ...patch };

    if (key === 'lessons') {
      const db = {};
      if (merged.zh !== undefined) db.title_zh = merged.zh;
      if (merged.py !== undefined) db.title_py = merged.py;
      if (merged.vn !== undefined) db.title_vn = merged.vn;
      if (merged.chips !== undefined) db.chips = merged.chips;
      if (merged.status !== undefined) db.status = merged.status;
      if (merged.visibility !== undefined) db.visibility = merged.visibility;
      if (merged.hsk_level !== undefined || merged.hsk !== undefined) {
        db.hsk_level = Number(merged.hsk_level != null ? merged.hsk_level : merged.hsk) || 1;
      }
      if (merged.badge !== undefined || merged.num !== undefined) {
        const m = merged.num != null ? Number(merged.num) : String(merged.badge || '').match(/(\d+)/);
        const num = merged.num != null ? Number(merged.num) : (m ? Number(m[1]) : undefined);
        if (num != null) db.num = num;
      }
      const { data, error } = await sb.from('lessons').update(db).eq('id', row.id).select().single();
      if (error) throw new Error(error.message);
      return lessonRowToItem(data);
    }

    if (key === 'vocab') {
      const item = Object.assign(vocabRowToItem(row), merged);
      delete item.id; delete item.lessonId;
      const db = itemToVocabRow(item, row.lesson_id, row.n);
      const { data, error } = await sb.from('lesson_vocab').update(db).eq('id', row.id).select().single();
      if (error) throw new Error(error.message);
      return vocabRowToItem(data);
    }

    // exercises: chỉ payload được patch (giống admin) + giữ id hệ thống
    delete merged.id; delete merged.n; delete merged.lessonId;
    const payload = Object.assign({}, row.payload || {}, merged);
    const { data, error } = await sb.from('lesson_exercises')
      .update({ payload }).eq('id', row.id).select().single();
    if (error) throw new Error(error.message);
    return exerciseRowToItem(data);
  },

  async remove(key, id) {
    const row = await findRow(key, id);
    if (!row) return false;
    const table = key === 'lessons' ? 'lessons' : (key === 'vocab' ? 'lesson_vocab' : 'lesson_exercises');
    const { error } = await getClient().from(table).delete().eq('id', row.id);
    if (error) throw new Error(error.message);
    return true;
  },

  // Xóa toàn bộ nội dung thuộc một bài học (dùng khi xóa bài)
  async removeByLesson(key, lessonId) {
    const sb = getClient();
    let q;
    if (key === 'vocab') q = sb.from('lesson_vocab').delete().eq('lesson_id', lessonId);
    else {
      const kind = KIND_OF[key];
      if (!kind) return 0;
      q = sb.from('lesson_exercises').delete().eq('lesson_id', lessonId).eq('kind', kind);
    }
    const { data, error } = await q.select('id');
    if (error) throw new Error(error.message);
    return (data || []).length;
  },

  async setAll(key, items) {
    if (!COLLECTIONS.includes(key)) return false;
    const sb = getClient();
    const arr = Array.isArray(items) ? items : [];
    if (key === 'lessons') {
      await wipeAll(); // lessons là cha — xoá lessons đồng nghĩa mất hết nội dung (FK cascade)
      for (const l of arr) await Store.add('lessons', l);
      return true;
    }
    if (key === 'vocab') {
      await sb.from('lesson_vocab').delete().neq('id', EMPTY_UUID);
    } else if (KIND_OF[key]) {
      await sb.from('lesson_exercises').delete().eq('kind', KIND_OF[key]);
    }
    for (const item of arr) await Store.add(key, item);
    return true;
  },

  async replaceAll(data) {
    if (!data || typeof data !== 'object') return false;
    migrateDoc(data); // chuẩn hóa schema (meta→lessons, gán id/lessonId)
    await wipeAll();
    await importData(data);
    return true;
  },

  async reset() {
    const seed = readSeed();
    migrateDoc(seed);
    await wipeAll();
    await importData(seed);
    return await Store.all();
  },
};

module.exports = { Store, COLLECTIONS, ID_FIELD, LESSON_LINKED, genId };
