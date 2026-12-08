/* ============================================
   Mandarin Learning API · Supabase Client
   Singleton client dùng service_role key — CHỈ
   chạy server-side (bypass RLS). Lấy giá trị từ
   dashboard Supabase (Settings → API) hoặc file
   mandarin-platform/.env. Không bao giờ commit,
   không đưa vào frontend.

   Dùng chung cho server và các CLI script.
   ============================================ */

const { createClient } = require('@supabase/supabase-js');

let _client = null;

/** Khởi tạo client (idempotent — thiếu env thì throw ngay). */
function getClient() {
  if (_client) return _client;

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error(
      'Thiếu biến môi trường SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY.\n' +
      'Lấy từ dashboard Supabase (Settings → API) và set vào file .env (local) hoặc dashboard Render.'
    );
  }

  _client = createClient(url, key, {
    auth: {
      // Server dùng key riêng, không giữ session người dùng
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  return _client;
}

/** Gọi lúc boot để fail-fast khi cấu hình sai. */
function initSupabase() {
  getClient();
  console.log('[supabase] Đã khởi tạo client (service_role, server-side)');
}

/**
 * Xác thực Bearer JWT của người dùng (Supabase Auth).
 * Trả user {id, email, ...} hoặc null khi token sai/hết hạn.
 */
async function getUserFromJwt(token) {
  if (!token) return null;
  const { data, error } = await getClient().auth.getUser(token);
  if (error || !data || !data.user) return null;
  return data.user;
}

module.exports = { getClient, initSupabase, getUserFromJwt };
