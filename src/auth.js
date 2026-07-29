/* ============================================
   Mandarin Learning API · Auth Module (zero-dependency)
   - Băm mật khẩu bằng Node built-in `crypto` (scrypt)
   - Session token ngẫu nhiên (randomBytes), lưu file sessions.json
   - Users lưu file users.json (tách khỏi db.json để không lộ hash qua /api/_export/all)

   ⚠️ PHIÊN BẢN NÀY DÀNH CHO 1 SERVER (Render free/single). Nếu scale ngang
   (nhiều instance) cần chuyển sessions sang Redis/store dùng chung.
   ============================================ */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');

// TTL session (mặc định 7 ngày, có thể override qua env)
const SESSION_TTL_MS = (Number(process.env.SESSION_TTL_DAYS) || 7) * 24 * 60 * 60 * 1000;

// scrypt params (N=16384 → ~80ms/hash, đủ mạnh cho admin nội bộ)
const SCRYPT_N = 16384, SCRYPT_R = 8, SCRYPT_P = 1, SCRYPT_KEYLEN = 64;

/* ─── File helpers ─── */
function readJson(file, fallback) {
  try {
    if (fs.existsSync(file)) {
      const raw = fs.readFileSync(file, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch (e) {
    console.warn('[auth] Không đọc được', path.basename(file), ':', e.message);
  }
  return fallback;
}

function writeJson(file, obj) {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(obj, null, 2));
    return true;
  } catch (e) {
    console.error('[auth] Lỗi ghi', path.basename(file), ':', e.message);
    return false;
  }
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

/* ─── Password hashing (scrypt) ─── */
function hashPassword(plain) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(plain), salt, SCRYPT_KEYLEN,
    { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P }).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(plain, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, hash] = parts;
  try {
    const computed = crypto.scryptSync(String(plain), salt, SCRYPT_KEYLEN,
      { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P }).toString('hex');
    // So sánh hằng-thời-gian để chống timing attack
    return crypto.timingSafeEqual(Buffer.from(computed, 'hex'), Buffer.from(hash, 'hex'));
  } catch (e) {
    return false;
  }
}

/* ─── Users CRUD ─── */
function loadUsers() {
  ensureDataDir();
  return readJson(USERS_FILE, { users: [], nextId: 1 });
}
function saveUsers(db) { return writeJson(USERS_FILE, db); }

/** Lần đầu khởi động: seed admin mặc định nếu chưa có user nào */
function ensureDefaultAdmin() {
  const db = loadUsers();
  if (Array.isArray(db.users) && db.users.length > 0) return null;
  const username = process.env.ADMIN_DEFAULT_USERNAME || 'admin';
  const password = process.env.ADMIN_DEFAULT_PASSWORD || 'admin123';
  const user = {
    id: db.nextId || 1,
    username,
    passwordHash: hashPassword(password),
    role: 'admin',
    createdAt: new Date().toISOString(),
  };
  db.users = [user];
  db.nextId = user.id + 1;
  saveUsers(db);
  console.warn('\n  ⚠️  Đã tạo ADMIN MẶC ĐỊNH:');
  console.warn('     username: ' + username);
  console.warn('     password: ' + password);
  console.warn('     👉 ĐỔI MẬT KHẨU NGAY sau khi đăng nhập!\n');
  return user;
}

function findUser(username) {
  const db = loadUsers();
  return (db.users || []).find(u => u.username.toLowerCase() === String(username).toLowerCase());
}
function findUserById(id) {
  const db = loadUsers();
  return (db.users || []).find(u => String(u.id) === String(id));
}
function listUsersSafe() {
  const db = loadUsers();
  return (db.users || []).map(u => ({ id: u.id, username: u.username, role: u.role, createdAt: u.createdAt }));
}
function addUser({ username, password, role }) {
  const db = loadUsers();
  username = String(username || '').trim();
  if (!username) throw new Error('Tên đăng nhập không được để trống');
  if (String(password || '').length < 4) throw new Error('Mật khẩu tối thiểu 4 ký tự');
  if ((db.users || []).some(u => u.username.toLowerCase() === username.toLowerCase()))
    throw new Error('Tên đăng nhập đã tồn tại');
  const user = {
    id: db.nextId || (db.users || []).reduce((m, u) => Math.max(m, u.id), 0) + 1,
    username, passwordHash: hashPassword(password),
    role: role === 'admin' ? 'admin' : 'editor',
    createdAt: new Date().toISOString(),
  };
  db.users = (db.users || []).concat(user);
  db.nextId = user.id + 1;
  saveUsers(db);
  return stripHash(user);
}
function changePassword(id, newPassword) {
  if (String(newPassword || '').length < 4) throw new Error('Mật khẩu mới tối thiểu 4 ký tự');
  const db = loadUsers();
  const i = (db.users || []).findIndex(u => String(u.id) === String(id));
  if (i === -1) throw new Error('Không tìm thấy user');
  db.users[i].passwordHash = hashPassword(newPassword);
  saveUsers(db);
  return true;
}
function deleteUser(id, currentUserId) {
  const db = loadUsers();
  const admins = (db.users || []).filter(u => u.role === 'admin');
  const target = (db.users || []).find(u => String(u.id) === String(id));
  if (!target) throw new Error('Không tìm thấy user');
  if (String(id) === String(currentUserId)) throw new Error('Không thể xóa chính mình');
  // Không cho xóa admin cuối cùng
  if (target.role === 'admin' && admins.length <= 1) throw new Error('Không thể xóa admin cuối cùng');
  db.users = (db.users || []).filter(u => String(u.id) !== String(id));
  saveUsers(db);
  return true;
}
function stripHash(u) {
  if (!u) return null;
  const { passwordHash, ...safe } = u;
  return safe;
}

/* ─── Sessions ─── */
function loadSessions() { return readJson(SESSIONS_FILE, {}); }
function saveSessions(s) { return writeJson(SESSIONS_FILE, s); }

function createSession(user) {
  const sessions = loadSessions();
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  sessions[token] = {
    userId: user.id,
    username: user.username,
    role: user.role,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  };
  saveSessions(sessions);
  return token;
}
function destroySession(token) {
  if (!token) return false;
  const sessions = loadSessions();
  if (!sessions[token]) return false;
  delete sessions[token];
  saveSessions(sessions);
  return true;
}
/** Lấy user từ token. Tự dọn session hết hạn. Trả user (không hash) hoặc null */
function getUserBySession(token) {
  if (!token) return null;
  const sessions = loadSessions();
  const sess = sessions[token];
  if (!sess) return null;
  if (Date.now() > sess.expiresAt) {
    delete sessions[token];
    saveSessions(sessions);
    return null;
  }
  const user = findUserById(sess.userId);
  if (!user) {
    delete sessions[token];
    saveSessions(sessions);
    return null;
  }
  return { ...stripHash(user), role: user.role };
}

module.exports = {
  SESSION_TTL_MS,
  hashPassword, verifyPassword,
  ensureDefaultAdmin,
  findUser, findUserById, listUsersSafe, addUser, changePassword, deleteUser,
  createSession, destroySession, getUserBySession,
  USERS_FILE, SESSIONS_FILE,
};
