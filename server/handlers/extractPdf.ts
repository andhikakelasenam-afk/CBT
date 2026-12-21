import { z } from 'zod';
import { extractText } from 'unpdf';
import { formatGeminiErrorMessage, GEMINI_TEXT_MODEL, getGeminiClient, isGeminiConfigured } from '../lib/gemini.js';
import { readJsonBody, sendJson, setSecurityHeaders, type ApiRequest, type ApiResponse } from '../lib/http.js';
import { HttpAuthError, requireAuth } from '../lib/supabase.js';

const ExtractPdfSchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  base64Data: z.string().min(16),
  generateSummary: z.boolean().optional().default(true),
  subjectName: z.string().trim().max(100).optional(),
});

const MAX_PDF_BYTES = 8 * 1024 * 1024; // 8 MB (aman untuk Vercel & server JSON limit)

export async function handleExtractPdf(req: ApiRequest, res: ApiResponse) {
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
    await requireAuth(req, ['admin', 'guru']);
    const rawBody = await readJsonBody(req, 12 * 1024 * 1024);
    const parsed = ExtractPdfSchema.safeParse(rawBody);
    if (!parsed.success) {
      sendJson(res, 400, {
        error: 'Data PDF tidak valid.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const cleanBase64 = parsed.data.base64Data.replace(/^data:application\/pdf;base64,/i, '');
    const buffer = Buffer.from(cleanBase64, 'base64');

    if (buffer.byteLength === 0 || buffer.byteLength > MAX_PDF_BYTES) {
      sendJson(res, 400, { error: 'Ukuran file PDF melebihi batas maksimal 8 MB.' });
      return;
    }

    // Validasi magic bytes %PDF-
    const header = buffer.subarray(0, 5).toString('ascii');
    if (header !== '%PDF-') {
      sendJson(res, 400, { error: 'File bukan dokumen PDF yang valid.' });
      return;
    }

    const extracted = await extractText(new Uint8Array(buffer), { mergePages: true });
    let text = String(extracted.text || '').trim();
    const pageCount = typeof extracted.totalPages === 'number' ? extracted.totalPages : 0;

    // Jika PDF berupa scan gambar tanpa lapisan teks, fallback ke pembacaan dokumen multimodal Gemini jika aktif
    let usedOcrFallback = false;
    let summary: string | null = null;
    let summaryWarning: string | null = null;

    if (text.length < 40 && isGeminiConfigured()) {
      try {
        const ai = getGeminiClient();
        const ocrInteraction = await ai.interactions.create({
          model: GEMINI_TEXT_MODEL,
          system_instruction:
            'Anda adalah asisten ekstraksi dokumen ajar SD Kelas 6. Ekstrak seluruh teks penting dari dokumen PDF secara rapi dan akurat dalam bahasa Indonesia. Jangan mengarang fakta di luar dokumen.',
          input: [
            {
              type: 'document',
              mime_type: 'application/pdf',
              data: cleanBase64,
            },
            {
              type: 'text',
              text: 'Ekstrak isi teks materi pembelajaran dari dokumen PDF ini secara terstruktur.',
            },
          ],
          store: false,
        });
        const ocrText = (ocrInteraction.output_text || '').trim();
        if (ocrText.length > 0) {
          text = ocrText;
          usedOcrFallback = true;
        }
      } catch (err) {
        const mapped = formatGeminiErrorMessage(err);
        summaryWarning = `Teks PDF sangat sedikit dan OCR Gemini gagal: ${mapped.message}`;
      }
    }

    if (parsed.data.generateSummary && text.length >= 40) {
      if (isGeminiConfigured()) {
        try {
          const ai = getGeminiClient();
          const clipped = text.slice(0, 18000);
          const subjectNote = parsed.data.subjectName ? `Mata pelajaran: ${parsed.data.subjectName}. ` : '';
          const summaryInteraction = await ai.interactions.create({
            model: GEMINI_TEXT_MODEL,
            system_instruction:
              'Ringkas materi ajar SD Kelas 6 menjadi poin-poin inti belajar yang jelas, ramah anak, dan mudah dijadikan kisi-kisi soal. Maksimal 8 poin ringkas dalam Bahasa Indonesia.',
            input: `${subjectNote}Ringkas materi berikut untuk siswa Kelas 6 SD:\n\n${clipped}`,
            generation_config: { thinking_level: 'low' },
            store: false,
          });
          summary = (summaryInteraction.output_text || '').trim() || null;
        } catch (err) {
          const mapped = formatGeminiErrorMessage(err);
          summaryWarning = `Ekstraksi teks berhasil, namun ringkasan AI gagal: ${mapped.message}`;
        }
      } else {
        summaryWarning = 'Ringkasan otomatis memerlukan konfigurasi GEMINI_API_KEY di server.';
      }
    }

    sendJson(res, 200, {
      fileName: parsed.data.fileName,
      pageCount,
      fileSizeBytes: buffer.byteLength,
      extractedText: text,
      summary,
      usedOcrFallback,
      warning: summaryWarning,
    });
  } catch (err) {
    if (err instanceof HttpAuthError) {
      sendJson(res, err.status, { error: err.message });
      return;
    }
    if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
      sendJson(res, 413, { error: 'Ukuran request terlalu besar.' });
      return;
    }
    if (err instanceof Error && err.message === 'INVALID_JSON') {
      sendJson(res, 400, { error: 'Format JSON tidak valid.' });
      return;
    }
    sendJson(res, 500, { error: 'Gagal mengekstrak teks dari file PDF.' });
  }
}
