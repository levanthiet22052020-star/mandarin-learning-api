/* ============================================
   Mandarin Learning API · Export Script (CLI, MongoDB)
   Xuất data hiện tại trong MongoDB thành file data.js
   (cùng định dạng web học load được).
   Chạy: npm run export-js
   Yêu cầu: set MONGODB_URI trong file .env trước.
   ============================================ */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { initMongo, closeMongo } = require('./mongo');
const { Store } = require('./store');
const { exportJs } = require('./exportJs');

const OUT_FILE = path.join(__dirname, '..', 'data', 'data.js');

async function main() {
  await initMongo();
  await Store.init();
  const db = await Store.all();
  await closeMongo();

  fs.writeFileSync(OUT_FILE, exportJs(db), 'utf8');
  console.log('✅ Đã xuất data.js tại:', OUT_FILE);
}

main().catch(e => {
  console.error('❌', e.message);
  process.exit(1);
});
