import { z } from 'zod';
import { formatGeminiErrorMessage, GEMINI_TEXT_MODEL, getGeminiClient } from '../lib/gemini.js';
import { readJsonBody, sendJson, setSecurityHeaders, type ApiRequest, type ApiResponse } from '../lib/http.js';
import { HttpAuthError, requireAuth } from '../lib/supabase.js';

const GradeEssaySchema = z.object({
  stem: z.string().trim().min(3).max(4000),
  studentAnswer: z.string().trim().min(1).max(6000),
  rubric: z.string().max(4000).optional().default(''),
  maxPoints: z.number().positive().max(200),
});

export async function handleGradeEssay(req: ApiRequest, res: ApiResponse) {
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
    const rawBody = await readJsonBody(req);
    const parsed = GradeEssaySchema.safeParse(rawBody);
    if (!parsed.success) {
      sendJson(res, 400, { error: 'Data koreksi uraian tidak valid.' });
      return;
    }

    const { stem, studentAnswer, rubric, maxPoints } = parsed.data;
    const ai = getGeminiClient();

    const interaction = await ai.interactions.create({
      model: GEMINI_TEXT_MODEL,
      system_instruction:
        'Anda adalah asisten penilaian guru SD Kelas 6. Berikan saran skor objektif (0 hingga skor maksimal) dan umpan balik singkat yang membangun untuk membantu guru melakukan koreksi akhir manual.',
      input: [
        `Pertanyaan:\n${stem}`,
        `Skor Maksimal: ${maxPoints}`,
        rubric.trim() ? `Rubrik / Kata Kunci:\n${rubric.trim()}` : 'Rubrik: Nilai ketepatan konsep, kelengkapan, dan kejelasan bahasa siswa Kelas 6 SD.',
        `Jawaban Siswa:\n${studentAnswer}`,
      ].join('\n\n'),
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            suggestedScore: { type: 'number' },
            feedback: { type: 'string' },
            reasoning: { type: 'string' },
          },
          required: ['suggestedScore', 'feedback', 'reasoning'],
        },
      },
    });

    const rawText = (interaction.output_text || '').trim();
    if (!rawText) {
      sendJson(res, 502, { error: 'Gemini tidak memberikan saran penilaian.' });
      return;
    }

    const out = JSON.parse(rawText) as {
      suggestedScore?: number;
      feedback?: string;
      reasoning?: string;
    };

    const clamped = Math.max(0, Math.min(maxPoints, Number(out.suggestedScore) || 0));
    sendJson(res, 200, {
      suggestedScore: Math.round(clamped * 100) / 100,
      feedback: String(out.feedback || '').trim(),
      reasoning: String(out.reasoning || '').trim(),
      model: GEMINI_TEXT_MODEL,
    });
  } catch (err) {
    if (err instanceof HttpAuthError) {
      sendJson(res, err.status, { error: err.message });
      return;
    }
    const mapped = formatGeminiErrorMessage(err);
    sendJson(res, mapped.status, { error: mapped.message });
  }
}
