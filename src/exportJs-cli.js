/* ============================================
   Mandarin Learning API · Export Script (CLI)
   Xuất db.json thành file data.js
   Chạy: npm run export-js
   ============================================ */

const fs = require('fs');
const path = require('path');
const { exportJs } = require('./exportJs');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const OUT_FILE = path.join(DATA_DIR, 'data.js');

if (!fs.existsSync(DB_FILE)) {
  console.error('❌ db.json chưa tồn tại! Chạy: npm run seed');
  process.exit(1);
}

const db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
fs.writeFileSync(OUT_FILE, exportJs(db), 'utf8');

console.log('✅ Đã xuất data.js tại:', OUT_FILE);
