/* ============================================
   Mandarin Learning API · MongoDB Connection
   Singleton kết nối tới MongoDB Atlas qua biến
   môi trường MONGODB_URI. Dùng chung cho server
   và các CLI script (createUser, seed, exportJs).

   Lấy connection string từ MongoDB Atlas:
   mongodb+srv://<user>:<pass>@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority
   Set vào biến môi trường MONGODB_URI (local: file .env,
   production: dashboard Render).
   ============================================ */

const { MongoClient } = require('mongodb');

// Tên DB. Ưu tiên tham số ?dbname= trong URI, không thì mặc định 'mandarin_learning'.
// (Atlas thường gộp tất cả vào 1 cluster, ta dùng DB riêng để gọn.)
const DB_NAME = process.env.MONGODB_DB || 'mandarin_learning';

let _client = null;
let _db = null;

/** Khởi tạo connection (idempotent — gọi nhiều lần chỉ connect 1 lần). */
async function initMongo() {
  if (_db) return _db;

  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error(
      'Thiếu biến môi trường MONGODB_URI.\n' +
      'Lấy connection string từ MongoDB Atlas và set MONGODB_URI (file .env local hoặc dashboard Render).'
    );
  }

  // Chẩn đoán: in loại URI (SRV vs STANDARD) để debug trên Render.
  // KHÔNG in credentials — chỉ in schema.
  const uriType = uri.startsWith('mongodb+srv://')
    ? 'SRV (mongodb+srv://) ✓ khuyến nghị cho Render'
    : uri.startsWith('mongodb://')
      ? 'STANDARD (mongodb://) ✗ hay lỗi TLS trên Render'
      : 'KHÔNG HỢP LỆ';
  console.log(`[mongo] Loại URI đang dùng: ${uriType}`);

  _client = new MongoClient(uri, {
    // Giới hạn time chờ kết nối để Render không treo lâu khi URI sai
    serverSelectionTimeoutMS: 15000,
  });

  await _client.connect();
  _db = _client.db(DB_NAME);
  console.log(`[mongo] Đã kết nối DB "${DB_NAME}"`);
  return _db;
}

/** Lấy instance Db (phải gọi initMongo() trước). */
function getDb() {
  if (!_db) {
    throw new Error('Mongo chưa khởi tạo. Gọi await initMongo() trước.');
  }
  return _db;
}

/** Lấy instance MongoClient (dùng cho shutdown / các thao tác cấp cluster). */
function getClient() {
  return _client;
}

/** Đóng connection (dùng khi shutdown gọn). */
async function closeMongo() {
  if (_client) {
    await _client.close();
    _client = null;
    _db = null;
  }
}

module.exports = { initMongo, getDb, getClient, closeMongo, DB_NAME };
