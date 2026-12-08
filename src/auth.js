/* ============================================
   Mandarin Learning API · Auth Module (Supabase Auth)
   - Đăng nhập bằng email + mật khẩu qua Supabase Auth
     (GoTrue) — token là JWT access_token của Supabase.
   - Server xác thực Bearer JWT bằng auth.getUser(token).
   - "Admin" = is_platform_admin hoặc owner/teacher của
     ít nhất 1 center (RLS schema lo phần còn lại).
   - Quản lý user đi qua auth.admin (service_role).

   Tài khoản giáo viên được tạo khi go-live (trigger
   handle_new_user tự dựng profiles + personal center) —
   không còn seed admin mặc định như bản Mongo.
   ============================================ */

const { getClient, getUserFromJwt } = require('./supabase');

/* ─── Role helpers ─── */

/** User có quyền "admin" không: platform admin hoặc owner/teacher của 1 center. */
async function isAdminUser(user) {
  if (!user || !user.id) return false;
  const sb = getClient();
  const { data: prof } = await sb.from('profiles')
    .select('is_platform_admin').eq('id', user.id).maybeSingle();
  if (prof && prof.is_platform_admin) return true;
  const { data: mem } = await sb.from('center_members')
    .select('role').eq('user_id', user.id).in('role', ['owner', 'teacher']).limit(1);
  return !!(mem && mem.length);
}

/** Role hiển thị (admin/editor) cho response login/users. */
async function displayRole(su) {
  return (await isAdminUser(su)) ? 'admin' : 'editor';
}

/** User object gọn cho response (không hash/token). */
async function safeUser(su) {
  let username = su.email ? su.email.split('@')[0] : 'user';
  try {
    const { data: prof } = await getClient().from('profiles')
      .select('full_name').eq('id', su.id).maybeSingle();
    if (prof && prof.full_name) username = prof.full_name;
  } catch (_) { /* dùng fallback */ }
  return {
    id: su.id,
    username,
    email: su.email || '',
    role: await displayRole(su),
    createdAt: su.created_at || null,
  };
}

/* ─── Login ─── */

/**
 * Đăng nhập email + mật khẩu → { token (JWT), user }.
 * Throw Error với .status = 401 khi sai thông tin.
 */
async function login(email, password) {
  const { data, error } = await getClient().auth.signInWithPassword({
    email: String(email || '').trim(),
    password: String(password || ''),
  });
  if (error || !data || !data.session) {
    const e = new Error('Email hoặc mật khẩu không đúng');
    e.status = 401;
    throw e;
  }
  return { token: data.session.access_token, user: await safeUser(data.user) };
}

/* ─── Xác thực token (thay cho session lookup cũ) ─── */

/** Lấy user từ Bearer token. Trả user hoặc null (token sai/hết hạn). */
async function getUserBySession(token) {
  const su = await getUserFromJwt(token);
  if (!su) return null;
  return { id: su.id, email: su.email || '', username: su.email || '', role: await displayRole(su) };
}

/** Đăng xuất: JWT là stateless — server không revoke được, client tự xoá session. */
async function destroySession(_token) {
  return true;
}

/* ─── Users CRUD (qua auth.admin, service_role) ─── */

async function listUsersSafe() {
  const sb = getClient();
  const { data: res, error } = await sb.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (error) throw new Error(error.message);
  const { data: profs } = await sb.from('profiles').select('id, full_name, is_platform_admin');
  const profMap = new Map((profs || []).map((p) => [p.id, p]));
  const { data: mems } = await sb.from('center_members').select('user_id, role');
  const memMap = new Map();
  (mems || []).forEach((m) => {
    if (!memMap.has(m.user_id) || m.role === 'owner' || m.role === 'teacher') memMap.set(m.user_id, m.role);
  });
  return (res.users || []).map((u) => {
    const p = profMap.get(u.id);
    return {
      id: u.id,
      username: (p && p.full_name) || (u.email ? u.email.split('@')[0] : 'user'),
      email: u.email || '',
      role: (p && p.is_platform_admin) ? 'admin' : (memMap.get(u.id) || 'editor'),
      createdAt: u.created_at || null,
    };
  });
}

/** Tạo user mới: username phải là email (Supabase Auth đăng nhập bằng email). */
async function addUser({ username, password, role }) {
  const email = String(username || '').trim().toLowerCase();
  if (!email || !email.includes('@')) throw new Error('Tên đăng nhập phải là địa chỉ email (Supabase Auth)');
  if (String(password || '').length < 6) throw new Error('Mật khẩu tối thiểu 6 ký tự');
  const sb = getClient();
  const { data, error } = await sb.auth.admin.createUser({
    email,
    password: String(password),
    email_confirm: true,
    user_metadata: { full_name: email.split('@')[0] },
  });
  if (error) throw new Error(error.message);
  const u = data && data.user;
  return {
    id: u.id,
    username: email.split('@')[0],
    email,
    role: role === 'admin' ? 'admin' : 'editor',
  };
}

async function changePassword(id, newPassword) {
  if (String(newPassword || '').length < 6) throw new Error('Mật khẩu mới tối thiểu 6 ký tự');
  const { error } = await getClient().auth.admin.updateUserById(id, { password: String(newPassword) });
  if (error) throw new Error(error.message);
  return true;
}

async function deleteUser(id, currentUserId) {
  if (String(id) === String(currentUserId)) throw new Error('Không thể xóa chính mình');
  const { error } = await getClient().auth.admin.deleteUser(id);
  if (error) throw new Error(error.message);
  return true;
}

module.exports = {
  isAdminUser, displayRole, safeUser,
  login, getUserBySession, destroySession,
  listUsersSafe, addUser, changePassword, deleteUser,
};
