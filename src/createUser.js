/* ============================================
   Mandarin Learning API · CreateUser CLI
   Tạo / thêm admin user từ command line.
   Chạy: npm run add-user -- <username> <password> [role]
      role: admin (mặc định) | editor
   ============================================ */

const { addUser, listUsersSafe } = require('./auth');

const [, , username, password, role] = process.argv;

if (!username || !password) {
  console.log('Cách dùng: npm run add-user -- <username> <password> [role]');
  console.log('  role: admin (mặc định) | editor');
  console.log('Ví dụ:  npm run add-user -- teacher teach2026 editor');
  process.exit(1);
}

try {
  const u = addUser({ username, password, role: role || 'admin' });
  console.log('✅ Đã tạo user:');
  console.log('   id       :', u.id);
  console.log('   username :', u.username);
  console.log('   role     :', u.role);
  console.log('\nDanh sách user hiện có:');
  listUsersSafe().forEach(x => console.log('   -', x.id, x.username, '(' + x.role + ')'));
} catch (e) {
  console.error('❌', e.message);
  process.exit(1);
}
