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
const COLLECTIONS = ['vocab', 'warmup', 'dialogs', 'fill', 'sort', 'match', 'mc', 'convo', 'grammar', 'meta'];

// Field dùng làm id cho mỗi collection
// - vocab dùng 'n' (số thứ tự)
// - warmup dùng 'letter'
// - các collection có mảng con phức (dialogs/convo/grammar) dùng index-based id
//   nên admin phải PUT/DELETE theo index, không dùng add id tự tăng
// - meta là object đơn (lưu trong mảng 1 phần tử), index-based
const ID_FIELD = {
  vocab: 'n',
  warmup: 'letter',
  fill: null,    // mảng phẳng, xử lý theo index
  sort: null,
  match: null,
  mc: null,
  dialogs: null, // mảng object phức, xử lý theo index
  convo: null,
  grammar: null, // mảng object phức, xử lý theo index
  meta: null,    // object đơn (meta[0])
};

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
        return _db;
      }
    }
  } catch (e) {
    console.warn('[store] Không đọc được db.json, dùng seed:', e.message);
  }
  // Seed lần đầu
  _db = readSeed();
  persist();
  return _db;
}

function persist() {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(DB_FILE, JSON.stringify(_db, null, 2));
  } catch (e) {
    console.error('[store] Lỗi ghi db.json:', e.message);
  }
}

const Store = {
  collections: COLLECTIONS,

  all() {
    return load();
  },

  list(key) {
    load();
    return _db[key] || [];
  },

  get(key, id) {
    load();
    const arr = _db[key] || [];
    const fld = ID_FIELD[key];
    if (fld) return arr.find(x => String(x[fld]) === String(id));
    // index-based
    const i = Number(id);
    return Number.isInteger(i) ? arr[i] : undefined;
  },

  add(key, item) {
    load();
    const arr = _db[key] || (_db[key] = []);
    const fld = ID_FIELD[key];
    if (fld) {
      const max = arr.reduce((m, x) => {
        const v = fld === 'n' ? Number(x[fld]) || 0 :
                  fld === 'letter' ? (x[fld] ? x[fld].charCodeAt(0) : 0) : 0;
        return Math.max(m, v);
      }, 0);
      if (fld === 'n') item[fld] = max + 1;
      else if (fld === 'letter') item[fld] = String.fromCharCode(max + 1);
    }
    arr.push(item);
    persist();
    return item;
  },

  update(key, id, patch) {
    load();
    const arr = _db[key] || [];
    const fld = ID_FIELD[key];
    let i = -1;
    if (fld) i = arr.findIndex(x => String(x[fld]) === String(id));
    else { i = Number(id); if (!Number.isInteger(i) || i < 0 || i >= arr.length) i = -1; }
    if (i === -1) return null;
    arr[i] = Object.assign({}, arr[i], patch);
    if (fld) arr[i][fld] = id; // giữ nguyên id
    persist();
    return arr[i];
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
    persist();
    return true;
  },

  reset() {
    _db = readSeed();
    persist();
    return _db;
  },
};

module.exports = { Store, COLLECTIONS, ID_FIELD };
