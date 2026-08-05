/* ============================================
   Mandarin Learning API · File Parser
   Trích text thuần từ buffer file upload (PDF/Word/TXT).
   Kết quả truyền vào generateLesson({ sourceText }) như dán text tay.
   ============================================ */

const { PDFParse } = require('pdf-parse');
const mammoth = require('mammoth');
const path = require('path');

// Tiền tố message lỗi do parseFile tự throw (route handler check để set 400 thay 502)
const FILE_ERROR_PREFIXES = ['PDF', 'Word', 'File', 'Chưa hỗ trợ', 'Định dạng', 'Không đọc'];

/**
 * Lấy text thuần từ buffer file upload.
 * @param {Buffer} buffer  - nội dung file (multer memoryStorage)
 * @param {string} mimetype - mime type từ multer
 * @param {string} originalname - tên file gốc (lấy extension)
 * @returns {Promise<{ text: string, pages?: number }>}
 * @throws {Error} message bắt đầu bằng 1 trong FILE_ERROR_PREFIXES nếu lỗi định dạng/parse
 */
async function parseFile(buffer, mimetype, originalname) {
  const ext = path.extname(originalname || '').toLowerCase();

  // ── PDF (pdf-parse v2: new PDFParse({ data }) → getText()) ──
  if (mimetype === 'application/pdf' || ext === '.pdf') {
    try {
      const parser = new PDFParse({ data: new Uint8Array(buffer) });
      const result = await parser.getText();
      const text = (result && typeof result.text === 'string' ? result.text : '').trim();
      if (!text) throw new Error('PDF không có text (có thể là ảnh scan — chưa hỗ trợ OCR)');
      return { text, pages: result.total };
    } catch (e) {
      // Lỗi đã là của mình (message bắt đầu đúng prefix) → throw nguyên
      if (FILE_ERROR_PREFIXES.some(p => e.message.startsWith(p))) throw e;
      throw new Error('Không đọc được PDF: ' + e.message);
    }
  }

  // ── Word .docx (mammoth extractRawText) ──
  if (mimetype === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || ext === '.docx') {
    try {
      const r = await mammoth.extractRawText({ arrayBuffer: buffer });
      const text = (r && r.value ? r.value : '').trim();
      if (!text) throw new Error('Word .docx rỗng hoặc không có text');
      return { text };
    } catch (e) {
      if (FILE_ERROR_PREFIXES.some(p => e.message.startsWith(p))) throw e;
      throw new Error('Không đọc được Word .docx: ' + e.message);
    }
  }

  // ── .doc cũ (97-2003) — mammoth không hỗ trợ ──
  if (mimetype === 'application/msword' || ext === '.doc') {
    throw new Error('Chưa hỗ trợ .doc cũ — hãy lưu lại thành .docx hoặc .pdf rồi upload');
  }

  // ── TXT + các text/* variants ──
  if (mimetype === 'text/plain' || ext === '.txt' || (mimetype && mimetype.startsWith('text/'))) {
    const text = buffer.toString('utf8').trim();
    if (!text) throw new Error('File TXT rỗng');
    return { text };
  }

  throw new Error(`Định dạng không hỗ trợ: ${mimetype || ext || '(không rõ)'}`);
}

module.exports = { parseFile, FILE_ERROR_PREFIXES };
