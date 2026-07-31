/* ============================================
   Mandarin Learning API · Seed Script (MongoDB)
   Force re-seed MongoDB từ data/seed.json:
   xóa sạch tất cả collection nội dung rồi insert lại.
   Dùng khi muốn đặt lại data về mặc định.

   Lưu ý: server cũng tự seed khi DB rỗng, nên script
   này chỉ cần chạy khi muốn RESET về seed mặc định.
   Chạy: npm run seed
   Yêu cầu: set MONGODB_URI trong file .env trước.
   ============================================ */

require('dotenv').config();
const { initMongo, closeMongo } = require('./mongo');
const { Store } = require('./store');
const COLLECTIONS = require('./store').COLLECTIONS;

async function main() {
  await initMongo();
  await Store.init();

  const data = await Store.reset();
  console.log('✅ Đã reset MongoDB về seed mặc định:');
  COLLECTIONS.forEach(k => console.log(`   - ${k}: ${data[k].length} items`));
  await closeMongo();
}

main().catch(e => {
  console.error('❌', e.message);
  process.exit(1);
});
