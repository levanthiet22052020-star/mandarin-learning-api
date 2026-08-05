/* ============================================
   Gemini AI helper — sinh trọn bộ bài học HSK
   từ bài gốc / chủ đề người dùng cung cấp.
   Key GEMINI_API_KEY đọc từ process.env (Render).
   ============================================ */

const GEMINI_URL =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';

const SYSTEM_PROMPT = `Bạn là chuyên gia soạn giáo trình tiếng Trung (HSK) cho người Việt.
Nhiệm vụ: TRÍCH XUẤT nội dung bài học TỪ BÀI GỐC người dùng cung cấp.

═══ NGUYÊN TẮC NGUỒN NGHIÊM NGẶT ═══
- NGUỒN DUY NHẤT: bài gốc người dùng cung cấp — có thể là TEXT (field sourceText) HOẶC ẢNH/PDF đính kèm (inline_data). Nếu có ảnh/PDF đính kèm, hãy ĐỌC nội dung (OCR) rồi trích xuất như bình thường.
- CHỈ TRÍCH XUẤT — KHÔNG sáng tạo, KHÔNG bịa, KHÔNG bổ sung từ/khái niệm ngoài bài gốc.
- pinyin phải KHỚP chính xác với từ/câu trong bài gốc. Nghĩa tiếng Việt phải dựa trên ngữ cảnh bài gốc, không thay bằng từ đồng nghĩa ngoài.
- Nếu bài gốc KHÔNG có đủ vocab/điểm ngữ pháp/bài tập → để mảng RỖNG [] cho phần đó, KHÔNG tự bổ sung.
- Nếu bài gốc quá ngắn/thiếu → trả lời ít phần, KHÔNG phóng đại.
- Nếu KHÔNG CÓ bài gốc (chỉ có topic) → MỚI được phép sáng tạo dựa trên topic, nhưng phải ghi rõ trong lesson.chips rằng đây là "do AI sáng tạo".

═══ QUY TẮC ĐỊNH DẠNG ═══
- zh: tiếng Trung giản thể.
- py: pinyin có dấu chuẩn (vd "xià yǔ"), KHÔNG dùng số cho thanh điệu.
- vn: dịch Việt tự nhiên, chính xác, phù hợp ngữ cảnh bài gốc.
- pos (vocab): 1 trong: Danh từ, Động từ, Tính từ, Phó từ, Đại từ, Trợ từ, Lượng từ, Số lượng từ.
- dialogs.lines[].sp: index 0-based vào mảng chars (0 = nhân vật đầu).
- mc: đúng 4 opts, ans là index đúng (0-3).
- match.ri: index (0-based) của vế phải ĐÚNG, theo mảng right sắp xếp theo thứ tự xuất hiện.
- sort.words: mảng đã XÁO TRỘN; ans là câu đúng sau ghép (không khoảng trắng).
- fill: pre + blank + post ghép lại = câu đúng; ans = blank.
- warmup: CHỌN từ vocab đã trích xuất (6 từ tiêu biểu), letter = A/B/C..., ans = letter đúng.
- convo.pairs: cặp hỏi/đáp dựa trên dialogs hoặc câu trong bài gốc.
- grammar: chỉ trích điểm ngữ pháp THỰC SỰ xuất hiện trong bài gốc (title, titleZh, sub, rules[], note).
- Số lượng: tùy thuộc bài gốc — KHÔNG cố ý phồng số. Thường vocab 8-24, fill 5-10, sort 4-8, match 4-6, mc 6-12, grammar 1-3.

QUAN TRỌNG: Trả về CHỈ JSON hợp lệ đúng schema, KHÔNG markdown fence, KHÔNG giải thích.`;

// JSON Schema ép cấu trúc output — 9 phần + lesson metadata.
// Lưu ý: grammar được đơn giản hóa (bỏ formula/table lồng phức tạp) vì
// schema quá sâu dễ bị Gemini reject. Admin có thể thêm bảng sau qua form grammar.
const LESSON_SCHEMA = {
  type: 'object',
  properties: {
    lesson: {
      type: 'object',
      properties: {
        zh:    { type: 'string' },
        py:    { type: 'string' },
        vn:    { type: 'string' },
        chips: {
          type: 'array',
          items: {
            type: 'object',
            properties: { icon: { type: 'string' }, text: { type: 'string' } },
          },
        },
      },
      required: ['zh', 'py', 'vn'],
    },
    vocab: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          zh:    { type: 'string' },
          py:    { type: 'string' },
          vn:    { type: 'string' },
          pos:   { type: 'string' },
          em:    { type: 'string' },
          ex_zh: { type: 'string' },
          ex_py: { type: 'string' },
          ex_vn: { type: 'string' },
        },
        required: ['zh', 'py', 'vn', 'pos'],
      },
    },
    warmup: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          img:    { type: 'string' },
          label:  { type: 'string' },
          py:     { type: 'string' },
          letter: { type: 'string' },
          ans:    { type: 'string' },
        },
        required: ['img', 'label', 'py', 'letter', 'ans'],
      },
    },
    dialogs: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          scene: { type: 'string' },
          chars: { type: 'array', items: { type: 'string' } },
          lines: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                sp: { type: 'integer' },
                zh: { type: 'string' },
                py: { type: 'string' },
                vn: { type: 'string' },
              },
              required: ['sp', 'zh', 'py', 'vn'],
            },
          },
        },
        required: ['scene', 'chars', 'lines'],
      },
    },
    fill: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          pre:   { type: 'string' },
          blank: { type: 'string' },
          post:  { type: 'string' },
          hint:  { type: 'string' },
          ans:   { type: 'string' },
          exp:   { type: 'string' },
        },
        required: ['pre', 'blank', 'post', 'ans'],
      },
    },
    sort: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          words: { type: 'array', items: { type: 'string' } },
          ans:   { type: 'string' },
          vn:    { type: 'string' },
        },
        required: ['words', 'ans', 'vn'],
      },
    },
    match: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          left:  { type: 'string' },
          right: { type: 'string' },
          ri:    { type: 'integer' },
        },
        required: ['left', 'right', 'ri'],
      },
    },
    mc: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          q:    { type: 'string' },
          opts: { type: 'array', items: { type: 'string' } },
          ans:  { type: 'integer' },
        },
        required: ['q', 'opts', 'ans'],
      },
    },
    convo: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          pairs: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                q:    { type: 'string' },
                q_py: { type: 'string' },
                q_vn: { type: 'string' },
                a:    { type: 'string' },
                a_py: { type: 'string' },
                a_vn: { type: 'string' },
              },
              required: ['q', 'q_vn', 'a', 'a_vn'],
            },
          },
        },
        required: ['title', 'pairs'],
      },
    },
    grammar: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title:    { type: 'string' },
          titleZh:  { type: 'string' },
          sub:      { type: 'string' },
          rules: {
            type: 'array',
            items: {
              type: 'object',
              properties: { label: { type: 'string' }, text: { type: 'string' } },
            },
          },
          note: { type: 'string' },
        },
        required: ['title', 'sub'],
      },
    },
  },
  required: ['lesson', 'vocab', 'dialogs', 'fill', 'sort', 'mc', 'grammar'],
};

/**
 * Sinh bài học bằng Gemini.
 * @param {object} opts
 * @param {string} [opts.sourceText] — bài gốc (text tự do, có thể có tiếng Trung + dịch).
 * @param {string} [opts.topic]     — chủ đề (vd "Thời tiết & Sức khỏe").
 * @param {string} [opts.level]     — cấp độ HSK (vd "HSK 1").
 * @returns {Promise<object>} bài học theo LESSON_SCHEMA.
 */
async function generateLesson({ sourceText, topic, level, filePart }) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    const err = new Error('GEMINI_API_KEY chưa được cấu hình trên server');
    err.status = 500;
    throw err;
  }

  const userPrompt = [
    sourceText ? `=== BÀI GỐC ===\n${sourceText}` : '(Không có bài gốc text — hãy ĐỌC nội dung file đính kèm nếu có, hoặc tự sáng tạo theo chủ đề.)',
    topic ? `\n=== CHỦ ĐỀ ===\n${topic}` : '',
    `\n=== CẤP ĐỘ ===\n${level || 'HSK 1-2'}`,
    '\nHãy trích xuất/sáng tạo đầy đủ 9 phần theo schema.',
  ].join('\n');

  // Build parts: luôn có text prompt. Nếu có filePart (PDF/ảnh scan) → append inline_data
  // để Gemini Vision OCR nội dung ảnh rồi trích xuất.
  const parts = [{ text: userPrompt }];
  if (filePart && filePart.data) {
    parts.push({ inline_data: { mime_type: filePart.mimeType, data: filePart.data } });
  }

  let resp;
  try {
    resp = await fetch(GEMINI_URL, {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: 'user', parts }],
        generationConfig: {
          // temperature thấp = output chính xác, bám sát bài gốc, ít sáng tạo lan man.
          temperature: 0.2,
          responseMimeType: 'application/json',
          responseSchema: LESSON_SCHEMA,
        },
      }),
    });
  } catch (e) {
    // Lỗi mạng (không gọi được Gemini)
    const err = new Error('Không kết nối được tới Gemini: ' + e.message);
    err.status = 502;
    throw err;
  }

  if (!resp.ok) {
    const detail = await resp.text().catch(() => '');
    const err = new Error(`Gemini trả ${resp.status}: ${detail.slice(0, 300)}`);
    err.status = 502;
    throw err;
  }

  const data = await resp.json();
  const txt = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!txt) {
    const blockReason = data?.promptFeedback?.blockReason;
    const err = new Error(
      'Gemini không trả nội dung' + (blockReason ? ` (blockReason: ${blockReason})` : '')
    );
    err.status = 502;
    throw err;
  }

  try {
    return JSON.parse(txt);
  } catch (e) {
    const err = new Error('Gemini trả về không phải JSON hợp lệ: ' + e.message);
    err.status = 502;
    throw err;
  }
}

module.exports = { generateLesson, LESSON_SCHEMA };
