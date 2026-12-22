import { lookup } from 'node:dns/promises';
import { extractImages, extractText, getDocumentProxy, inspectPages } from 'unpdf';
import { z } from 'zod';
import {
  formatGeminiErrorMessage,
  GEMINI_TEXT_MODEL,
  getGeminiClient,
} from '../lib/gemini.js';
import {
  convertPdfToMarkdown,
  formatCloudflareErrorMessage,
  generateCloudflareJson,
} from '../lib/cloudflareAI.js';
import {
  readJsonBody,
  sendJson,
  setSecurityHeaders,
  type ApiRequest,
  type ApiResponse,
} from '../lib/http.js';
import { HttpAuthError, requireAuth } from '../lib/supabase.js';

const ImportQuestionSchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  storagePath: z.string().trim().max(500).optional(),
  sourceUrl: z.string().trim().url().max(2048).optional(),
  sourceText: z.string().trim().min(80).max(60000).optional(),
  subjectName: z.string().trim().min(2).max(120),
  provider: z.enum(['gemini', 'cloudflare']).optional().default('gemini'),
}).superRefine((value, ctx) => {
  const hasMaterialText = Boolean(value.sourceText);
  const hasPdfSource = Boolean(value.storagePath || value.sourceUrl);
  if (hasMaterialText && hasPdfSource) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Pilih satu sumber: teks Materi Online atau file PDF.',
      path: ['sourceText'],
    });
  } else if (!hasMaterialText && !hasPdfSource) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Pilih file PDF atau sumber teks Materi Online.',
      path: ['sourceText'],
    });
  }
});

const MAX_PDF_BYTES = 8 * 1024 * 1024;
const MAX_PAGES = 40;
const MAX_IMAGE_ASSETS = 16;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const SIGNED_URL_SECONDS = 60 * 60 * 24 * 365;
const STORAGE_BUCKET = 'cbt-assets';

const QuestionTypeEnum = z.enum([
  'pg',
  'pg_kompleks',
  'benar_salah',
  'menjodohkan',
  'isian_singkat',
  'uraian',
]);

type QuestionType = z.infer<typeof QuestionTypeEnum>;

interface ExtractedQuestionImage {
  ref: string;
  pageNumber: number;
  imageNumber: number;
  width: number;
  height: number;
  data: Uint8Array;
}

interface ParsedQuestion {
  question_type: QuestionType;
  difficulty?: 'mudah' | 'sedang' | 'sulit';
  topic?: string;
  stem: string;
  points?: number;
  options?: Array<{ id: string; text: string }>;
  correct_choice?: string;
  correct_choices?: string[];
  match_left?: Array<{ id: string; text: string }>;
  match_right?: Array<{ id: string; text: string }>;
  match_pairs?: Array<{ left_id: string; right_id: string }>;
  accepted_answers?: string[];
  keywords?: string[];
  rubric?: string;
  explanation?: string;
  source_page?: number;
  image_ref?: string | null;
  image_alt?: string;
  has_illustration?: boolean;
  needs_review?: boolean;
}

function isAllowedGoogleHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === 'google.com' ||
    host.endsWith('.google.com') ||
    host === 'googleusercontent.com' ||
    host.endsWith('.googleusercontent.com')
  );
}

async function assertPublicGoogleUrl(url: URL): Promise<void> {
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    !isAllowedGoogleHost(url.hostname) ||
    (url.port && url.port !== '443')
  ) {
    throw new Error('Tautan harus berasal dari Google Drive atau Google Docs dan menggunakan HTTPS.');
  }

  const records = await lookup(url.hostname, { all: true, verbatim: true });
  if (records.length === 0) {
    throw new Error('Alamat Google Drive tidak dapat ditemukan.');
  }
  for (const record of records) {
    const address = record.address.toLowerCase();
    if (
      address === '::1' ||
      address === '0.0.0.0' ||
      address.startsWith('127.') ||
      address.startsWith('10.') ||
      address.startsWith('192.168.') ||
      address.startsWith('169.254.') ||
      address.startsWith('fc') ||
      address.startsWith('fd') ||
      address.startsWith('fe80:')
    ) {
      throw new Error('Alamat tujuan Google Drive tidak valid.');
    }
  }
}

function resolveGooglePdfUrl(input: string): URL {
  const original = new URL(input);
  if (original.protocol !== 'https:' || !isAllowedGoogleHost(original.hostname)) {
    throw new Error('Gunakan link Google Drive atau Google Docs yang dapat diakses dengan HTTPS.');
  }

  if (original.hostname.toLowerCase() === 'docs.google.com') {
    const docId = /^\/document\/d\/([a-zA-Z0-9_-]+)/.exec(original.pathname)?.[1];
    if (!docId) {
      throw new Error('Link Google Docs tidak dikenali. Gunakan link dokumen, bukan folder.');
    }
    return new URL(
      'https://docs.google.com/document/d/' + encodeURIComponent(docId) + '/export?format=pdf',
    );
  }

  const fileId =
    /\/file\/d\/([a-zA-Z0-9_-]+)/.exec(original.pathname)?.[1] ||
    original.searchParams.get('id');
  if (!fileId) {
    throw new Error('Link Google Drive tidak dikenali. Gunakan link file PDF, bukan link folder.');
  }
  return new URL(
    'https://drive.google.com/uc?export=download&id=' + encodeURIComponent(fileId),
  );
}

async function fetchGooglePdf(startUrl: URL): Promise<Buffer> {
  let current = startUrl;
  for (let hop = 0; hop <= 4; hop += 1) {
    await assertPublicGoogleUrl(current);
    const response = await fetch(current, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(20000),
      headers: {
        Accept: 'application/pdf, application/octet-stream;q=0.9',
        'User-Agent': 'CBT-Cerdas-Kelas-6/1.0',
      },
    });

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location || hop === 4) {
        throw new Error('Google Drive mengalihkan link terlalu banyak. Salin ulang link berbagi PDF.');
      }
      current = new URL(location, current);
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(
        response.status === 401 || response.status === 403
          ? 'File Google Drive belum dapat dibaca. Ubah akses menjadi “Siapa saja yang memiliki link — Pelihat”.'
          : 'Google Drive menolak permintaan (HTTP ' + response.status + ').',
      );
    }

    const announcedLength = Number(response.headers.get('content-length') || 0);
    if (announcedLength > MAX_PDF_BYTES) {
      await response.body?.cancel();
      throw new Error('Ukuran PDF maksimal 8 MB.');
    }
    if (!response.body) throw new Error('Isi file Google Drive kosong.');

    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      while (true) {
        const result = await reader.read();
        if (result.done) break;
        total += result.value.byteLength;
        if (total > MAX_PDF_BYTES) {
          await reader.cancel();
          throw new Error('Ukuran PDF maksimal 8 MB.');
        }
        chunks.push(Buffer.from(result.value));
      }
    } finally {
      reader.releaseLock();
    }

    return Buffer.concat(chunks, total);
  }

  throw new Error('Gagal mengunduh PDF dari Google Drive.');
}

async function getPdfBytes(
  input: z.infer<typeof ImportQuestionSchema>,
  userId: string,
  userClient: Awaited<ReturnType<typeof requireAuth>>['userClient'],
): Promise<Buffer> {
  if (input.storagePath) {
    const prefix = 'question-imports/' + userId + '/';
    if (!input.storagePath.startsWith(prefix) || input.storagePath.includes('..')) {
      throw new Error('Lokasi file sementara tidak valid.');
    }
    const result = await userClient.storage.from(STORAGE_BUCKET).download(input.storagePath);
    if (result.error || !result.data) {
      throw new Error('Gagal membaca file yang diunggah: ' + (result.error?.message || 'file tidak ditemukan'));
    }
    const arrayBuffer = await result.data.arrayBuffer();
    if (arrayBuffer.byteLength > MAX_PDF_BYTES) throw new Error('Ukuran PDF maksimal 8 MB.');
    return Buffer.from(arrayBuffer);
  }

  if (input.sourceUrl) {
    const url = resolveGooglePdfUrl(input.sourceUrl);
    return fetchGooglePdf(url);
  }

  throw new Error('Pilih file PDF dari komputer atau masukkan link Google Drive.');
}

function resolveQuestionType(item: ParsedQuestion): QuestionType {
  const rawType = String(item.question_type || '').trim().toLowerCase();
  const parsedType = QuestionTypeEnum.safeParse(rawType);
  if (parsedType.success) return parsedType.data;

  const aliases: Record<string, QuestionType> = {
    'pilihan ganda': 'pg',
    pilihan_ganda: 'pg',
    multiple_choice: 'pg',
    'multiple choice': 'pg',
    'pilihan ganda kompleks': 'pg_kompleks',
    pilihan_ganda_kompleks: 'pg_kompleks',
    multiple_select: 'pg_kompleks',
    'benar/salah': 'benar_salah',
    true_false: 'benar_salah',
    'true/false': 'benar_salah',
    matching: 'menjodohkan',
    menjodohkan: 'menjodohkan',
    isian: 'isian_singkat',
    'isian singkat': 'isian_singkat',
    short_answer: 'isian_singkat',
    fill_in_the_blank: 'isian_singkat',
    essay: 'uraian',
    esai: 'uraian',
  };
  if (aliases[rawType]) return aliases[rawType];

  if (Array.isArray(item.match_left) && item.match_left.length > 0) return 'menjodohkan';
  if (Array.isArray(item.correct_choices) && item.correct_choices.length > 1) return 'pg_kompleks';

  const optionTexts = Array.isArray(item.options)
    ? item.options.map((option) => String(option.text || '').trim().toLowerCase())
    : [];
  if (optionTexts.length === 2 && optionTexts.includes('benar') && optionTexts.includes('salah')) {
    return 'benar_salah';
  }
  if (optionTexts.length >= 2) return 'pg';
  if ((item.accepted_answers || []).length > 0) return 'isian_singkat';
  if ((item.keywords || []).length > 0 || Boolean(item.rubric?.trim())) return 'uraian';

  // Ambiguous, option-less items are safest to review as short-answer drafts.
  return 'isian_singkat';
}

function normalizeQuestion(item: ParsedQuestion) {
  const rawTypeValid = QuestionTypeEnum.safeParse(item.question_type).success;
  const qType = resolveQuestionType(item);
  let optionsJson: unknown = null;
  let answerKeyJson: Record<string, unknown> = {};

  if (qType === 'pg') {
    optionsJson = Array.isArray(item.options) ? item.options.slice(0, 6) : [];
    answerKeyJson = { correct: String(item.correct_choice || 'A').toUpperCase() };
  } else if (qType === 'pg_kompleks') {
    optionsJson = Array.isArray(item.options) ? item.options.slice(0, 6) : [];
    const correct = Array.isArray(item.correct_choices)
      ? item.correct_choices.map((value) => String(value).toUpperCase())
      : [];
    answerKeyJson = { correct: correct.length ? correct : ['A'] };
  } else if (qType === 'benar_salah') {
    optionsJson = [
      { id: 'B', text: 'Benar' },
      { id: 'S', text: 'Salah' },
    ];
    answerKeyJson = {
      correct: String(item.correct_choice || 'B').toUpperCase() === 'S' ? 'S' : 'B',
    };
  } else if (qType === 'menjodohkan') {
    const left = Array.isArray(item.match_left) ? item.match_left.slice(0, 8) : [];
    const right = Array.isArray(item.match_right) ? item.match_right.slice(0, 8) : [];
    const pairs: Record<string, string> = {};
    for (const pair of item.match_pairs || []) {
      if (pair.left_id && pair.right_id) pairs[pair.left_id] = pair.right_id;
    }
    optionsJson = { left, right };
    answerKeyJson = { pairs };
  } else if (qType === 'isian_singkat') {
    answerKeyJson = {
      accepted: (item.accepted_answers || []).map((answer) => answer.trim()).filter(Boolean),
      case_sensitive: false,
    };
  } else {
    answerKeyJson = {
      keywords: (item.keywords || []).map((keyword) => keyword.trim()).filter(Boolean),
    };
  }

  const incompleteStructure =
    (qType === 'pg' && (!Array.isArray(item.options) || item.options.length < 2 || !item.correct_choice)) ||
    (qType === 'pg_kompleks' && (!Array.isArray(item.options) || item.options.length < 2 || !(item.correct_choices || []).length)) ||
    (qType === 'menjodohkan' && (!(item.match_left || []).length || !(item.match_right || []).length));

  return {
    question_type: qType,
    difficulty: item.difficulty || 'sedang',
    topic: item.topic?.trim() || null,
    stem: item.stem.trim(),
    points: Math.max(1, Math.min(100, Number(item.points) || (qType === 'uraian' ? 20 : 10))),
    options_json: optionsJson,
    answer_key_json: answerKeyJson,
    rubric: item.rubric?.trim() || null,
    explanation: item.explanation?.trim() || null,
    source_page: item.source_page || null,
    image_ref: item.image_ref || null,
    image_alt: item.image_alt?.trim() || null,
    has_illustration: Boolean(item.has_illustration),
    needs_review: Boolean(item.needs_review) || !rawTypeValid || incompleteStructure,
  };
}

export async function handleImportQuestions(req: ApiRequest, res: ApiResponse) {
  setSecurityHeaders(req, res);
  if (req.method === 'OPTIONS') {
    sendJson(res, 204, {});
    return;
  }
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Metode tidak diizinkan.' });
    return;
  }

  try {
    const context = await requireAuth(req, ['admin', 'guru']);
    const rawBody = await readJsonBody(req, 128 * 1024);
    const parsed = ImportQuestionSchema.safeParse(rawBody);
    if (!parsed.success) {
      sendJson(res, 400, {
        error: 'Data impor soal tidak valid.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const isMaterialSource = Boolean(parsed.data.sourceText);
    let buffer: Buffer | null = null;
    let pageCount = 0;
    let extractedText = '';
    const imageAssets: ExtractedQuestionImage[] = [];
    let skippedPageScanImages = 0;

    if (isMaterialSource) {
      // Material Online already stores extracted text; send that exact text to Gemini.
      // Do not generate new questions from the chapter explanation.
      extractedText = String(parsed.data.sourceText || '').trim();
      if (extractedText.length < 80) {
        sendJson(res, 422, { error: 'Isi Materi Online belum memiliki teks soal yang cukup untuk dibaca.' });
        return;
      }
    } else {
      buffer = await getPdfBytes(parsed.data, context.userId, context.userClient);
      if (buffer.byteLength === 0 || buffer.byteLength > MAX_PDF_BYTES) {
        sendJson(res, 400, { error: 'Ukuran PDF kosong atau melebihi batas maksimal 8 MB.' });
        return;
      }
      if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
        sendJson(res, 400, {
          error: 'File yang dipilih bukan PDF. Simpan dokumen Word atau Google Docs sebagai PDF terlebih dahulu.',
        });
        return;
      }

      const pdf = await getDocumentProxy(new Uint8Array(buffer), { maxImageSize: 16_777_216 });
      try {
        const extracted = await extractText(pdf, { mergePages: true });
        pageCount = extracted.totalPages;
        extractedText = String(extracted.text || '').trim();

        if (!pageCount) throw new Error('PDF tidak memiliki halaman yang dapat dibaca.');
        if (pageCount > MAX_PAGES) {
          sendJson(res, 400, {
            error: 'Dokumen memiliki ' + pageCount + ' halaman. Batas impor saat ini ' + MAX_PAGES + ' halaman per file. Pisahkan PDF menjadi beberapa bagian.',
          });
          return;
        }

        const inspection = await inspectPages(pdf);
        let totalImageBytes = 0;
        for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
          const pageInfo = inspection.pages[pageNumber - 1];
          const pageLooksLikeScan =
            pageInfo?.imageCount === 1 && (pageInfo.imageCoverage || 0) >= 0.72;
          if (pageLooksLikeScan) {
            skippedPageScanImages += 1;
            continue;
          }

          const pageImages = await extractImages(pdf, pageNumber, { format: 'png' });
          for (let index = 0; index < pageImages.length; index += 1) {
            const image = pageImages[index];
            if (image.width < 70 || image.height < 70) continue;
            if (imageAssets.length >= MAX_IMAGE_ASSETS) break;
            const bytes = Buffer.from(image.data);
            if (totalImageBytes + bytes.byteLength > MAX_IMAGE_BYTES) continue;

            const ref = 'P' + pageNumber + '-I' + (index + 1);
            imageAssets.push({
              ref,
              pageNumber,
              imageNumber: index + 1,
              width: image.width,
              height: image.height,
              data: new Uint8Array(bytes),
            });
            totalImageBytes += bytes.byteLength;
          }
          if (imageAssets.length >= MAX_IMAGE_ASSETS) break;
        }
      } finally {
        await pdf.loadingTask.destroy();
      }
    }

    const imageContext = imageAssets.length
      ? imageAssets
          .map(
            (image) =>
              image.ref + ': gambar asli yang diekstrak dari halaman ' + image.pageNumber +
              ', ukuran ' + image.width + 'x' + image.height + ' piksel.',
          )
          .join('\n')
      : (isMaterialSource
        ? 'Sumber Materi Online dikirim sebagai teks hasil pembacaan. Tidak ada aset gambar terpisah yang disertakan; jangan mengarang isi gambar.'
        : 'Tidak ada gambar tertanam yang dapat dipisahkan sebagai aset gambar terpisah. Jika PDF berupa scan, gunakan visual pada PDF sebagai konteks dan jangan mengarang aset gambar baru.');

    const prompt = [
      isMaterialSource
        ? 'Tugas Anda adalah MENEMUKAN DAN MENGAMBIL soal-soal yang SUDAH TERTULIS di dalam Materi Online untuk dimasukkan ke Bank Soal CBT Kelas 6 SD.'
        : 'Tugas Anda adalah mengimpor soal ujian yang sudah ada ke Bank Soal CBT Kelas 6 SD.',
      isMaterialSource
        ? 'Baca teks Materi Online secara menyeluruh. Ambil semua soal/latihan/evaluasi yang memang tercantum di dalam materi. JANGAN membuat soal baru dari uraian materi, JANGAN menambah jumlah soal, dan JANGAN mengubah maksud atau kalimat soal asli.'
        : 'Baca PDF sumber secara menyeluruh. Susun ulang soal menjadi butir-butir terpisah yang rapi; jangan membuat paket soal baru dan jangan mengubah maksud soal asli.',
      'Mata pelajaran: ' + parsed.data.subjectName + '.',
      '',
      'Aturan penting:',
      ...(isMaterialSource ? [
        '- MODE MATERI ONLINE: INI EKSTRAKSI SOAL, BUKAN GENERATOR SOAL. Jangan membuat pertanyaan baru berdasarkan uraian, ringkasan, definisi, atau penjelasan materi.',
        '- Ambil semua butir yang secara jelas merupakan soal/latihan/tugas/evaluasi yang sudah tercetak di materi. Ikuti jumlah asli; jangan membatasi jumlah, jangan mengurangi, menggabungkan, atau menggandakan soal.',
        '- Jika ada bagian pilihan ganda, isian singkat, dan uraian dalam satu materi, ambil semuanya dan klasifikasikan setiap butir sesuai bentuk aslinya.',
        '- Jangan mengubah soal menjadi tipe lain. Pertahankan teks pertanyaan dan seluruh opsi jawaban sesuai sumber; jangan menciptakan opsi pengganti.',
        '- Abaikan contoh kalimat, pertanyaan retoris, judul, tujuan pembelajaran, aktivitas penjelasan yang bukan soal, dan pertanyaan yang hanya digunakan sebagai contoh pembahasan.',
        '- Jika materi tidak memuat soal yang jelas, kembalikan questions sebagai array kosong. Jangan mengisi kekosongan dengan soal buatan sendiri.',
      ] : []),
      '- Pertahankan nomor, kalimat, angka, rumus, satuan, stimulus, sub-butir, dan konteks soal sedekat mungkin dengan sumber.',
      '- TENTUKAN JENIS SETIAP BUTIR SECARA OTOMATIS dari judul bagian, petunjuk pengerjaan, bentuk kalimat, dan struktur jawaban. Admin tidak menentukan tipe soal sebelum impor.',
      '- Gunakan judul bagian dan instruksi sebagai petunjuk utama sampai bagian berikutnya dimulai. Contoh: bagian "Pilihan Ganda" atau instruksi "pilih jawaban a, b, c, atau d" berarti pg; bagian "Isian Singkat"/"Isilah titik-titik" berarti isian_singkat; bagian "Uraian"/"Jawablah dengan jelas dan benar" berarti uraian.',
      '- Jika satu dokumen memiliki beberapa bagian, pertahankan jenis tiap bagian secara terpisah. Jangan mengubah semua soal menjadi pilihan ganda hanya karena bagian pertama berisi pilihan ganda.',
      '- Kenali juga pg_kompleks jika instruksi meminta lebih dari satu jawaban benar; benar_salah jika siswa menilai pernyataan benar atau salah; dan menjodohkan jika siswa memasangkan dua kolom.',
      '- Contoh pola naskah: bagian I pilihan ganda, bagian II isian singkat, dan bagian III uraian harus menghasilkan tiga jenis soal berbeda sesuai bagiannya, bukan satu jenis yang sama.',
      '- Setiap nomor utama menjadi satu butir. Pertahankan subbagian a/b sebagai bagian dari stem yang sama jika masih berada di bawah nomor utama yang sama; jangan memecahnya menjadi soal baru kecuali jelas bernomor mandiri.',
      '- Jangan masukkan petunjuk bagian, kop, identitas peserta, atau halaman kunci jawaban sebagai butir soal.',
      '- Untuk pilihan ganda, pecah semua pilihan A/B/C/D (atau jumlah pilihan yang tersedia) menjadi options dengan id dan teks yang sesuai.',
      '- Cocokkan kunci jawaban dengan nomor soal dan bagian yang benar. Abaikan halaman kunci jawaban sebagai sumber butir soal.',
      '- Jika ada kunci jawaban eksplisit pada dokumen, salin kunci itu. Jika tidak ada, hanya isi kunci dari hasil penyelesaian yang benar-benar yakin; jika ragu, tandai needs_review=true dan jangan mengarang.',
      '- Untuk uraian, ambil pedoman jawaban/rubrik jika disediakan. Jika dokumen hanya berisi soal tanpa kunci/rubrik, tandai needs_review=true agar guru memeriksa penilaian.',
      '- Jangan menebak kunci jawaban. Jika tidak yakin, tandai needs_review=true dan berikan explanation singkat tentang bagian yang perlu diperiksa.',
      '- Jika ada gambar/diagram yang penting bagi soal, set has_illustration=true. Isi image_ref hanya jika salah satu referensi gambar berikut benar-benar merupakan gambar yang tepat untuk soal tersebut; jika gambar adalah satu halaman scan penuh atau tidak cocok, kosongkan image_ref.',
      '- image_ref hanya boleh menggunakan ID persis dari daftar di bawah. Jangan membuat ID sendiri.',
      ...(parsed.data.provider === 'cloudflare'
        ? ['- MODE CLOUDFLARE: Anda hanya menerima teks/Markdown hasil konversi, bukan file gambar aslinya. Jangan mengisi image_ref untuk soal mana pun; isi image_ref dengan string kosong. Tetap tandai has_illustration=true bila teks atau keterangan gambar menunjukkan soal memakai ilustrasi, agar guru dapat menambahkan gambar manual.']
        : []),
      '- Jangan menempelkan gambar yang tidak berkaitan ke sebuah soal.',
      '- Sertakan source_page sesuai halaman sumber agar guru mudah memeriksa hasil.',
      '- Jika sebuah soal terpotong, ambigu, atau kunci tidak jelas, tandai needs_review=true.',
      '- Beri topic singkat jika bisa dikenali. Bobot default 10 poin, uraian 20 poin jika tidak disebutkan.',
      '- Output hanya objek JSON dengan properti tingkat atas questions berupa array. Setiap elemen harus memiliki question_type, difficulty, topic, stem, points, options, correct_choice, correct_choices, match_left, match_right, match_pairs, accepted_answers, keywords, rubric, explanation, source_page, image_ref, image_alt, has_illustration, dan needs_review.',
      '- Wajib isi question_type secara eksplisit untuk SETIAP butir dengan salah satu nilai: pg, pg_kompleks, benar_salah, menjodohkan, isian_singkat, uraian. Jangan menghilangkan question_type dan jangan memakai label bebas.',
      '- difficulty harus mudah, sedang, atau sulit. Jika tidak dapat ditentukan dari sumber, gunakan sedang.',
      '- options adalah array objek {id,text}; pasangan menjodohkan menggunakan match_left/match_right array {id,text} serta match_pairs array {left_id,right_id}. Untuk properti yang tidak relevan, gunakan array kosong atau string kosong.',
      '- Output JSON harus berbentuk {"questions":[...]}, tanpa pembungkus properti response dan tanpa markdown.',
      '- Jangan masukkan nomor soal ke dalam stem bila nomor dapat dipisahkan.',
      '',
      'Referensi gambar yang berhasil dipisahkan:',
      imageContext,
      '',
      isMaterialSource
        ? 'TEKS MATERI ONLINE (sumber asli; ekstrak hanya soal yang sudah ada):\n' + extractedText.slice(0, 60000)
        : 'Teks hasil pembacaan awal PDF (untuk membantu nomor halaman dan pemisahan soal):\n' +
          extractedText.slice(0, parsed.data.provider === 'cloudflare' ? 6000 : 26000),
    ].join('\n');

    let jsonText = '';
    if (isMaterialSource && parsed.data.provider === 'cloudflare') {
      sendJson(res, 400, { error: 'Impor dari Materi Online menggunakan Gemini agar soal asli dibaca dan tidak dibuat ulang.' });
      return;
    }

    if (parsed.data.provider === 'cloudflare') {
      // Word-exported PDFs usually contain a selectable text layer. We already
      // extract that text above with unpdf, so do not make Cloudflare's
      // toMarkdown conversion a hard dependency for these documents.
      let markdown = '';
      try {
        if (!buffer) throw new Error('Sumber PDF tidak tersedia untuk Cloudflare AI.');
        markdown = await convertPdfToMarkdown(buffer, parsed.data.fileName);
      } catch (conversionError) {
        if (extractedText.length < 40) {
          // For scanned/image-only PDFs there is no useful local text fallback.
          throw conversionError;
        }
        console.warn(
          '[Cloudflare AI] PDF conversion failed; falling back to locally extracted PDF text.',
          conversionError instanceof Error ? conversionError.message : String(conversionError),
        );
        markdown = extractedText;
      }

      const cloudflarePrompt = [
        prompt,
        '',
        'HASIL PEMBACAAN PDF (Cloudflare Markdown jika tersedia, atau teks hasil ekstraksi PDF lokal):',
        markdown.slice(0, 18000),
        '',
        'Gunakan teks dokumen ini sebagai sumber utama. Jika isi PDF berupa scan atau keterangan visual tidak cukup jelas, jangan mengarang; tandai needs_review=true.',
      ].join('\n');
      jsonText = await generateCloudflareJson(cloudflarePrompt);
    } else {
      const input: Array<Record<string, unknown>> = [
        { type: 'text', text: prompt },
      ];
      if (buffer) {
        input.push({
          type: 'document',
          mime_type: 'application/pdf',
          data: buffer.toString('base64'),
        });
      }
      for (const image of imageAssets) {
        input.push(
          { type: 'text', text: 'Referensi aset gambar ' + image.ref + '. Gunakan ref ini hanya jika gambar tersebut benar-benar bagian dari soal.' },
          { type: 'image', mime_type: 'image/png', data: Buffer.from(image.data).toString('base64') },
        );
      }
  
      const ai = getGeminiClient();
      const interaction = await ai.interactions.create({
        model: GEMINI_TEXT_MODEL,
        system_instruction:
          'Anda adalah spesialis digitalisasi naskah ujian sekolah dasar Indonesia. Anda sangat teliti dalam membaca naskah, memisahkan butir soal, mengenali jenis soal, mempertahankan gambar, dan tidak mengarang isi.',
        input,
        generation_config: { thinking_level: 'medium' },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              questions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    question_type: { type: 'string', enum: ['pg', 'pg_kompleks', 'benar_salah', 'menjodohkan', 'isian_singkat', 'uraian'] },
                    difficulty: { type: 'string', enum: ['mudah', 'sedang', 'sulit'] },
                    topic: { type: 'string' },
                    stem: { type: 'string' },
                    points: { type: 'number' },
                    options: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: { id: { type: 'string' }, text: { type: 'string' } },
                        required: ['id', 'text'],
                      },
                    },
                    correct_choice: { type: 'string' },
                    correct_choices: { type: 'array', items: { type: 'string' } },
                    match_left: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: { id: { type: 'string' }, text: { type: 'string' } },
                        required: ['id', 'text'],
                      },
                    },
                    match_right: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: { id: { type: 'string' }, text: { type: 'string' } },
                        required: ['id', 'text'],
                      },
                    },
                    match_pairs: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: { left_id: { type: 'string' }, right_id: { type: 'string' } },
                        required: ['left_id', 'right_id'],
                      },
                    },
                    accepted_answers: { type: 'array', items: { type: 'string' } },
                    keywords: { type: 'array', items: { type: 'string' } },
                    rubric: { type: 'string' },
                    explanation: { type: 'string' },
                    source_page: { type: 'integer' },
                    image_ref: { type: 'string' },
                    image_alt: { type: 'string' },
                    has_illustration: { type: 'boolean' },
                    needs_review: { type: 'boolean' },
                  },
                  required: ['question_type', 'stem'],
                },
              },
            },
            required: ['questions'],
          },
        },
      });
  
  
      jsonText = (interaction.output_text || '').trim();
    }

    if (!jsonText) {
      sendJson(res, 502, { error: parsed.data.provider === 'cloudflare' ? 'Cloudflare tidak berhasil menyusun soal. Coba unggah PDF yang lebih jelas atau gunakan Gemini.' : 'Gemini tidak berhasil menyusun soal. Coba unggah PDF yang lebih jelas.' });
      return;
    }

    let parsedOutput: { questions?: ParsedQuestion[] };
    try {
      parsedOutput = JSON.parse(jsonText) as { questions?: ParsedQuestion[] };
    } catch {
      sendJson(res, 502, { error: 'Hasil analisis AI tidak berbentuk JSON yang valid. Coba ulangi impor.' });
      return;
    }

    // Some Workers AI JSON-mode responses wrap the requested object in a "response" field.
    if (!Array.isArray(parsedOutput.questions)) {
      const wrapped = (parsedOutput as unknown as { response?: { questions?: ParsedQuestion[] } }).response;
      if (Array.isArray(wrapped?.questions)) parsedOutput = wrapped;
    }

    const normalized = (parsedOutput.questions || [])
      .filter((question) => typeof question.stem === 'string' && question.stem.trim().length > 0)
      .slice(0, 200)
      .map((question) =>
        normalizeQuestion(parsed.data.provider === 'cloudflare' ? { ...question, image_ref: null } : question),
      );

    if (normalized.length === 0) {
      sendJson(res, 422, { error: isMaterialSource
        ? 'Tidak ditemukan soal yang sudah tertulis di materi ini. Pastikan Materi Online berisi soal/latihan, bukan hanya penjelasan materi.'
        : 'Tidak ada butir soal yang berhasil dikenali dari PDF ini.' });
      return;
    }

    const imageByRef = new Map(imageAssets.map((image) => [image.ref, image]));
    const signedImageByRef = new Map<string, string>();
    const uploadWarnings: string[] = [];

    const refs = parsed.data.provider === 'cloudflare'
      ? []
      : Array.from(new Set(normalized.map((question) => question.image_ref).filter(Boolean) as string[]));
    for (const ref of refs) {
      const image = imageByRef.get(ref);
      if (!image) {
        uploadWarnings.push('Gambar ' + ref + ' tidak ditemukan; periksa kembali soal terkait.');
        continue;
      }

      const filePath =
        'question-images/' + context.userId + '/imports/' + Date.now() + '_' + ref.toLowerCase() + '.png';
      const uploadResult = await context.userClient.storage
        .from(STORAGE_BUCKET)
        .upload(filePath, Buffer.from(image.data), {
          contentType: 'image/png',
          upsert: false,
        });
      if (uploadResult.error) {
        uploadWarnings.push('Gambar dari halaman ' + image.pageNumber + ' gagal disimpan.');
        continue;
      }

      const signedResult = await context.userClient.storage
        .from(STORAGE_BUCKET)
        .createSignedUrl(filePath, SIGNED_URL_SECONDS);
      if (signedResult.error || !signedResult.data?.signedUrl) {
        uploadWarnings.push('Tautan gambar dari halaman ' + image.pageNumber + ' gagal dibuat.');
        continue;
      }
      signedImageByRef.set(ref, signedResult.data.signedUrl);
    }

    const questions = normalized.map((question) => ({
      ...question,
      image_url: question.image_ref ? signedImageByRef.get(question.image_ref) || null : null,
      image_ref: undefined,
    }));

    const warnings = [...uploadWarnings];
    if (parsed.data.provider === 'cloudflare') {
      warnings.push('Draf disusun dengan Cloudflare AI dari teks/Markdown PDF. Periksa kembali soal bergambar, grafik, dan diagram; tambahkan gambar secara manual bila diperlukan.');
    }
    if (isMaterialSource) {
      warnings.push('Soal diambil dari butir yang sudah tertulis di Materi Online. Tidak ada soal baru yang dibuat dari uraian materi.');
    }

    sendJson(res, 200, {
      fileName: parsed.data.fileName,
      pageCount,
      questionCount: questions.length,
      extractedImageCount: imageAssets.length,
      skippedPageScanImages,
      questions,
      warning: warnings.length ? warnings.join(' ') : null,
    });
  } catch (err) {
    if (err instanceof HttpAuthError) {
      sendJson(res, err.status, { error: err.message });
      return;
    }
    const rawMessage = err instanceof Error ? err.message : '';
    if (/CLOUDFLARE_/.test(rawMessage)) {
      const mapped = formatCloudflareErrorMessage(err);
      sendJson(res, mapped.status, { error: mapped.message });
      return;
    }
    if (err instanceof Error && /timed out|abort/i.test(err.message)) {
      sendJson(res, 408, { error: 'Pembacaan PDF terlalu lama. Coba gunakan PDF yang lebih kecil atau lebih jelas.' });
      return;
    }
    if (err instanceof Error && /GEMINI_NOT_CONFIGURED/.test(err.message)) {
      sendJson(res, 503, { error: 'GEMINI_API_KEY belum dikonfigurasi pada server.' });
      return;
    }
    const mapped = formatGeminiErrorMessage(err);
    const isGeminiServiceError = /API_KEY_INVALID|RESOURCE_EXHAUSTED|429|quota|NOT_FOUND|404|PERMISSION_DENIED/i.test(rawMessage);
    sendJson(res, isGeminiServiceError ? mapped.status : 400, {
      error: isGeminiServiceError ? mapped.message : rawMessage || 'Gagal memproses soal dari PDF.',
    });
  }
}
