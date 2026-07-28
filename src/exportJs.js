/* ============================================
   Mandarin Learning API · Export to data.js
   Sinh nội dung file data.js từ DB để web học
   có thể load trực tiếp (giữ nguyên tên biến).
   ============================================ */

// Tên biến trong data.js theo key trong DB
const VAR_MAP = {
  vocab: 'vocabData',
  warmup: 'wuData',
  dialogs: 'dialogData',
  fill: 'fillData',
  sort: 'sortData',
  match: 'matchData',
  mc: 'mcData',
  convo: 'convoData',
};

function exportJs(db) {
  const fmt = (arr) => JSON.stringify(arr, null, 2);
  const blocks = Object.entries(VAR_MAP).map(([key, name]) => {
    const arr = (db && Array.isArray(db[key])) ? db[key] : [];
    return `const ${name} = ${fmt(arr)};`;
  });
  const now = new Date().toLocaleString('vi-VN');
  return `/* ============================================
   HSK Bài 12 · DATA
   Tự sinh từ mandarin-learning-api · ${now}
   ============================================ */

${blocks.join('\n\n')}
`;
}

module.exports = { exportJs, VAR_MAP };
