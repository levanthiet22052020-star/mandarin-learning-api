/* ============================================
   Mandarin Learning API · Seed Script (Supabase)
   Force re-seed: xoá sạch dữ liệu nội dung trên
   Supabase rồi import lại từ data/seed.json.
   ⚠️ Destructive — chỉ chạy khi muốn RESET về seed.
   Chạy: npm run seed
   Yêu cầu: SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY
   + OWNER_EMAIL trong file .env.
   ============================================ */

require('dotenv').config();
const { initSupabase } = require('./supabase');
const { Store, COLLECTIONS } = require('./store');

async function main() {
  initSupabase();
  await Store.init();

  const data = await Store.reset();
  console.log('✅ Đã reset Supabase về seed mặc định:');
  COLLECTIONS.forEach(k => console.log(`   - ${k}: ${data[k].length} items`));
}

main().catch(e => {
  console.error('❌', e.message);
  process.exit(1);
});
