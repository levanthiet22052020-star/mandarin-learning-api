/* ============================================
   Mandarin Learning API · CreateUser CLI (Supabase Auth)
   Tạo user mới (đăng nhập bằng email) từ command line.
   Chạy: npm run add-user -- <email> <password> [role]
      role: admin (mặc định) | editor
   Yêu cầu: SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY
   trong file .env.
   ============================================ */

require('dotenv').config();
const { initSupabase } = require('./supabase');
const Auth = require('./auth');

const [, , username, password, role] = process.argv;

async function main() {
  if (!username || !password) {
    console.log('Cách dùng: npm run add-user -- <email> <password> [role]');
    console.log('  role: admin (mặc định) | editor');
    console.log('Ví dụ:  npm run add-user -- teacher@example.com teach2026 editor');
    process.exit(1);
  }

  initSupabase();

  try {
    const u = await Auth.addUser({ username, password, role: role || 'admin' });
    console.log('✅ Đã tạo user:');
    console.log('   id       :', u.id);
    console.log('   email    :', u.email);
    console.log('   role     :', u.role);
    console.log('\nDanh sách user hiện có:');
    const users = await Auth.listUsersSafe();
    users.forEach(x => console.log('   -', x.id, x.username, '(' + x.role + ')'));
  } catch (e) {
    console.error('❌', e.message);
    process.exitCode = 1;
  }
}

main();
