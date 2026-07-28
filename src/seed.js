/* ============================================
   Mandarin Learning API · Seed Script
   Khởi tạo db.json từ seed.json (lần đầu hoặc reset tay)
   Chạy: npm run seed
   ============================================ */

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const SEED_FILE = path.join(DATA_DIR, 'seed.json');

if (!fs.existsSync(SEED_FILE)) {
  console.error('❌ Không tìm thấy seed.json!');
  process.exit(1);
}

if (fs.existsSync(DB_FILE)) {
  console.log('ℹ️  db.json đã tồn tại. Ghi đè bằng seed.json...');
}

const seed = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
fs.writeFileSync(DB_FILE, JSON.stringify(seed, null, 2));

console.log('✅ Đã seed db.json từ seed.json');
console.log('   Collections:', Object.keys(seed).join(', '));
Object.entries(seed).forEach(([k, v]) => {
  console.log(`   - ${k}: ${v.length} items`);
});
