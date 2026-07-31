/* ============================================
   Mandarin Learning API · CreateUser CLI (MongoDB)
   Tạo / thêm admin user từ command line.
   Chạy: npm run add-user -- <username> <password> [role]
      role: admin (mặc định) | editor
   Yêu cầu: set MONGODB_URI trong file .env trước.
   ============================================ */

require('dotenv').config();
const { initMongo, closeMongo } = require('./mongo');
const Auth = require('./auth');

const [, , username, password, role] = process.argv;

async function main() {
  if (!username || !password) {
    console.log('Cách dùng: npm run add-user -- <username> <password> [role]');
    console.log('  role: admin (mặc định) | editor');
    console.log('Ví dụ:  npm run add-user -- teacher teach2026 editor');
    process.exit(1);
  }

  await initMongo();
  await Auth.initAuth();

  try {
    const u = await Auth.addUser({ username, password, role: role || 'admin' });
    console.log('✅ Đã tạo user:');
    console.log('   id       :', u.id);
    console.log('   username :', u.username);
    console.log('   role     :', u.role);
    console.log('\nDanh sách user hiện có:');
    const users = await Auth.listUsersSafe();
    users.forEach(x => console.log('   -', x.id, x.username, '(' + x.role + ')'));
  } catch (e) {
    console.error('❌', e.message);
    process.exitCode = 1;
  } finally {
    await closeMongo();
  }
}

main();
