/* ============================================
   Mandarin Learning API · Auth Module (MongoDB)
   - Băm mật khẩu bằng Node built-in `crypto` (scrypt)
   - Session token ngẫu nhiên (randomBytes)
   - Users & Sessions lưu collection MongoDB (bền vững
     qua restart, không bị reset như file JSON trên Render).

   Lưu ý: collection `users` tách riêng khỏi các collection
   nội dung để /api/_export/all không lộ hash password.
   ============================================ */

const crypto = require('crypto');
const { getDb } = require('./mongo');

const USERS_COLL = 'users';
const SESSIONS_COLL = 'sessions';

// TTL session (mặc định 7 ngày, có thể override qua env)
const SESSION_TTL_MS = (Number(process.env.SESSION_TTL_DAYS) || 7) * 24 * 60 * 60 * 1000;

// scrypt params (N=16384 → ~80ms/hash, đủ mạnh cho admin nội bộ)
const SCRYPT_N = 16384, SCRYPT_R = 8, SCRYPT_P = 1, SCRYPT_KEYLEN = 64;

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

function stripHash(u) {
  if (!u) return null;
  const { passwordHash, _id, ...safe } = u;
  return safe;
}

function coll(name) {
  return getDb().collection(name);
}

/** Tạo index cho users/sessions. Idempotent. */
async function initAuth() {
  await coll(USERS_COLL).createIndex({ username: 1 }, { unique: true });
  // sessions đánh index theo expiresAt (để tiện dọn tay hoặc dùng TTL index sau này)
  await coll(SESSIONS_COLL).createIndex({ expiresAt: 1 });
}

/* ─── Users CRUD ─── */

/** Lần đầu khởi động: seed admin mặc định nếu chưa có user nào. */
async function ensureDefaultAdmin() {
  await initAuth();
  const count = await coll(USERS_COLL).countDocuments();
  if (count > 0) return null;

  const username = process.env.ADMIN_DEFAULT_USERNAME || 'admin';
  const password = process.env.ADMIN_DEFAULT_PASSWORD || 'admin123';
  const user = {
    id: 1,
    username,
    passwordHash: hashPassword(password),
    role: 'admin',
    createdAt: new Date().toISOString(),
  };
  await coll(USERS_COLL).insertOne({ ...user });
  console.warn('\n  ⚠️  Đã tạo ADMIN MẶC ĐỊNH:');
  console.warn('     username: ' + username);
  console.warn('     password: ' + password);
  console.warn('     👉 ĐỔI MẬT KHẨU NGAY sau khi đăng nhập!\n');
  return user;
}

async function findUser(username) {
  const u = await coll(USERS_COLL).findOne(
    { username: { $regex: new RegExp('^' + escapeRegex(String(username)) + '$', 'i') } },
    { projection: { _id: 0 } }
  );
  return u;
}

async function findUserById(id) {
  const u = await coll(USERS_COLL).findOne({ id: Number(id) }, { projection: { _id: 0 } });
  return u;
}

async function listUsersSafe() {
  const users = await coll(USERS_COLL)
    .find({}, { projection: { _id: 0, passwordHash: 0 } })
    .toArray();
  return users;
}

async function getNextUserId() {
  // Lấy max(id) hiện có + 1 (id là số nguyên tăng dần)
  const docs = await coll(USERS_COLL)
    .find({}, { projection: { id: 1, _id: 0 } })
    .toArray();
  return docs.reduce((m, u) => Math.max(m, Number(u.id) || 0), 0) + 1;
}

async function addUser({ username, password, role }) {
  username = String(username || '').trim();
  if (!username) throw new Error('Tên đăng nhập không được để trống');
  if (String(password || '').length < 4) throw new Error('Mật khẩu tối thiểu 4 ký tự');
  const existing = await findUser(username);
  if (existing) throw new Error('Tên đăng nhập đã tồn tại');

  const id = await getNextUserId();
  const user = {
    id,
    username,
    passwordHash: hashPassword(password),
    role: role === 'admin' ? 'admin' : 'editor',
    createdAt: new Date().toISOString(),
  };
  await coll(USERS_COLL).insertOne({ ...user });
  return stripHash(user);
}

async function changePassword(id, newPassword) {
  if (String(newPassword || '').length < 4) throw new Error('Mật khẩu mới tối thiểu 4 ký tự');
  const numId = Number(id);
  const res = await coll(USERS_COLL).updateOne(
    { id: numId },
    { $set: { passwordHash: hashPassword(newPassword) } }
  );
  if (res.matchedCount === 0) throw new Error('Không tìm thấy user');
  return true;
}

async function deleteUser(id, currentUserId) {
  const numId = Number(id);
  const target = await coll(USERS_COLL).findOne({ id: numId });
  if (!target) throw new Error('Không tìm thấy user');
  if (String(id) === String(currentUserId)) throw new Error('Không thể xóa chính mình');
  const adminCount = await coll(USERS_COLL).countDocuments({ role: 'admin' });
  // Không cho xóa admin cuối cùng
  if (target.role === 'admin' && adminCount <= 1) throw new Error('Không thể xóa admin cuối cùng');
  await coll(USERS_COLL).deleteOne({ id: numId });
  return true;
}

/* ─── Sessions ─── */
async function createSession(user) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  await coll(SESSIONS_COLL).insertOne({
    token,
    userId: user.id,
    username: user.username,
    role: user.role,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  });
  return token;
}

async function destroySession(token) {
  if (!token) return false;
  const res = await coll(SESSIONS_COLL).deleteOne({ token });
  return res.deletedCount > 0;
}

/** Lấy user từ token. Tự dọn session hết hạn. Trả user (không hash) hoặc null. */
async function getUserBySession(token) {
  if (!token) return null;
  const sess = await coll(SESSIONS_COLL).findOne({ token });
  if (!sess) return null;
  if (Date.now() > sess.expiresAt) {
    await coll(SESSIONS_COLL).deleteOne({ token });
    return null;
  }
  const user = await findUserById(sess.userId);
  if (!user) {
    await coll(SESSIONS_COLL).deleteOne({ token });
    return null;
  }
  return { ...stripHash(user), role: user.role };
}

// Escape ký tự đặc biệt regex khi tìm username (case-insensitive)
function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

module.exports = {
  SESSION_TTL_MS,
  hashPassword, verifyPassword,
  initAuth, ensureDefaultAdmin,
  findUser, findUserById, listUsersSafe, addUser, changePassword, deleteUser,
  createSession, destroySession, getUserBySession,
  USERS_COLL, SESSIONS_COLL,
};
