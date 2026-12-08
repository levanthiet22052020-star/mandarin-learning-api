/* ============================================
   Mandarin Learning API · Export Script (CLI, Supabase)
   Xuất data hiện tại trong Supabase thành file data.js
   (cùng định dạng web học load được).
   Chạy: npm run export-js
   Yêu cầu: SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY
   trong file .env.
   ============================================ */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { initSupabase } = require('./supabase');
const { Store } = require('./store');
const { exportJs } = require('./exportJs');

const OUT_FILE = path.join(__dirname, '..', 'data', 'data.js');

async function main() {
  initSupabase();
  await Store.init();
  const db = await Store.all();

  fs.writeFileSync(OUT_FILE, exportJs(db), 'utf8');
  console.log('✅ Đã xuất data.js tại:', OUT_FILE);
}

main().catch(e => {
  console.error('❌', e.message);
  process.exit(1);
});
