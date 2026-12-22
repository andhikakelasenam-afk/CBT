import { z } from 'zod';
import { formatGeminiErrorMessage, GEMINI_TEXT_MODEL, getGeminiClient } from '../lib/gemini.js';
import { readJsonBody, sendJson, setSecurityHeaders, type ApiRequest, type ApiResponse } from '../lib/http.js';
import { HttpAuthError, requireAuth } from '../lib/supabase.js';

const QuestionTypeEnum = z.enum([
  'pg',
  'pg_kompleks',
  'benar_salah',
  'menjodohkan',
  'isian_singkat',
  'uraian',
]);

const GenerateSchema = z.object({
  subjectName: z.string().trim().min(2).max(120),
  topic: z.string().trim().min(2).max(200),
  materialText: z.string().max(24000).optional().default(''),
  questionCount: z.number().int().min(1).max(25),
  difficulty: z.enum(['mudah', 'sedang', 'sulit']).default('sedang'),
  questionTypes: z.array(QuestionTypeEnum).min(1).max(6),
  autoDetectTypes: z.boolean().optional().default(false),
});

export async function handleGenerateQuestions(req: ApiRequest, res: ApiResponse) {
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
    const parsed = GenerateSchema.safeParse(rawBody);
    if (!parsed.success) {
      sendJson(res, 400, {
        error: 'Parameter pembuatan soal tidak valid.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const { subjectName, topic, materialText, questionCount, difficulty, questionTypes, autoDetectTypes } = parsed.data;
    const ai = getGeminiClient();

    const promptLines = [
      `Buat tepat ${questionCount} butir soal CBT untuk siswa Kelas 6 SD (Kurikulum Merdeka Indonesia).`,
      `Mata Pelajaran: ${subjectName}`,
      `Topik / KD: ${topic}`,
      `Tingkat Kesulitan: ${difficulty}`,
      autoDetectTypes
        ? 'Tentukan jenis setiap soal secara otomatis berdasarkan isi materi dan karakteristik kompetensinya. Jenis yang tersedia: pg, pg_kompleks, benar_salah, menjodohkan, isian_singkat, uraian. Gunakan variasi yang wajar dan sesuai materi; tidak wajib memakai semua jenis dan jangan memaksakan jenis yang tidak cocok.'
        : `Jenis soal yang diizinkan (distribusikan merata): ${questionTypes.join(', ')}`,
      '',
      'Aturan format setiap tipe:',
      '- pg: options memiliki 4 pilihan id "A","B","C","D". correct_choice berisi satu huruf misal "B".',
      '- pg_kompleks: options memiliki 4 pilihan id "A","B","C","D". correct_choices berisi 2 atau 3 huruf benar misal ["A","C"].',
      '- benar_salah: options kosong atau [{"id":"B","text":"Benar"},{"id":"S","text":"Salah"}]. correct_choice berisi "B" atau "S".',
      '- menjodohkan: match_left berisi 3 item {"id":"L1".."L3","text":"..."}, match_right berisi 3 item {"id":"R1".."R3","text":"..."}, match_pairs berisi array pasangan {"left_id":"L1","right_id":"R2"}.',
      '- isian_singkat: accepted_answers berisi 1-3 variasi jawaban singkat yang benar.',
      '- uraian: rubric berisi panduan penilaian guru dan keywords berisi kata kunci jawaban.',
      ...(autoDetectTypes ? [
        '- Pilih jenis berdasarkan konten. Materi konseptual dapat cocok untuk pilihan ganda/benar-salah; istilah, definisi, atau fakta dapat cocok untuk isian; kemampuan menjelaskan, membandingkan, atau memberi alasan dapat cocok untuk uraian; gunakan menjodohkan bila ada pasangan konsep yang jelas.',
        '- Sebarkan jumlah soal secara seimbang hanya jika materi mendukung; utamakan kualitas dan relevansi, bukan kuota jenis tertentu.',
        '- question_type wajib diisi untuk tiap butir sesuai jenis yang Anda pilih.',
      ] : []),
      '',
      materialText.trim().length > 0
        ? `Gunakan acuan materi sumber berikut:\n${materialText.trim().slice(0, 18000)}`
        : 'Gunakan materi standar Kurikulum Merdeka Kelas 6 SD yang akurat.',
    ];

    const interaction = await ai.interactions.create({
      model: GEMINI_TEXT_MODEL,
      system_instruction:
        'Anda adalah penyusun soal ujian SD Kelas 6 profesional di Indonesia. Hasilkan soal yang jelas, akurat, bebas bias, sesuai usia 11-12 tahun, dan patuhi skema JSON dengan ketat.',
      input: promptLines.join('\n'),
      generation_config: { thinking_level: 'low' },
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
                  question_type: {
                    type: 'string',
                    enum: ['pg', 'pg_kompleks', 'benar_salah', 'menjodohkan', 'isian_singkat', 'uraian'],
                  },
                  difficulty: { type: 'string', enum: ['mudah', 'sedang', 'sulit'] },
                  topic: { type: 'string' },
                  stem: { type: 'string' },
                  points: { type: 'number' },
                  options: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        id: { type: 'string' },
                        text: { type: 'string' },
                      },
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
                  needs_review: { type: 'boolean' },
                },
                required: ['question_type', 'stem', 'points'],
              },
            },
          },
          required: ['questions'],
        },
      },
    });

    const jsonText = (interaction.output_text || '').trim();
    if (!jsonText) {
      sendJson(res, 502, { error: 'Gemini tidak mengembalikan daftar soal. Coba ulangi permintaan.' });
      return;
    }

    const parsedOutput = JSON.parse(jsonText) as { questions?: Array<Record<string, unknown>> };
    const normalized = (parsedOutput.questions || []).map((item) => {
      const qType = String(item.question_type || 'pg');
      let optionsJson: unknown = null;
      let answerKeyJson: Record<string, unknown> = {};

      if (qType === 'pg') {
        optionsJson = Array.isArray(item.options) ? item.options : [];
        answerKeyJson = { correct: String(item.correct_choice || 'A').toUpperCase() };
      } else if (qType === 'pg_kompleks') {
        optionsJson = Array.isArray(item.options) ? item.options : [];
        const arr = Array.isArray(item.correct_choices)
          ? item.correct_choices.map((x) => String(x).toUpperCase())
          : ['A'];
        answerKeyJson = { correct: arr };
      } else if (qType === 'benar_salah') {
        optionsJson = [
          { id: 'B', text: 'Benar' },
          { id: 'S', text: 'Salah' },
        ];
        answerKeyJson = { correct: String(item.correct_choice || 'B').toUpperCase() === 'S' ? 'S' : 'B' };
      } else if (qType === 'menjodohkan') {
        const left = Array.isArray(item.match_left) ? item.match_left : [];
        const right = Array.isArray(item.match_right) ? item.match_right : [];
        const pairsObj: Record<string, string> = {};
        if (Array.isArray(item.match_pairs)) {
          for (const p of item.match_pairs as Array<{ left_id?: string; right_id?: string }>) {
            if (p.left_id && p.right_id) {
              pairsObj[p.left_id] = p.right_id;
            }
          }
        }
        optionsJson = { left, right };
        answerKeyJson = { pairs: pairsObj };
      } else if (qType === 'isian_singkat') {
        optionsJson = null;
        answerKeyJson = {
          accepted: Array.isArray(item.accepted_answers)
            ? item.accepted_answers.map((a) => String(a).trim()).filter(Boolean)
            : [],
          case_sensitive: false,
        };
      } else {
        optionsJson = null;
        answerKeyJson = {
          keywords: Array.isArray(item.keywords)
            ? item.keywords.map((k) => String(k).trim()).filter(Boolean)
            : [],
        };
      }

      return {
        question_type: qType,
        difficulty: ['mudah', 'sedang', 'sulit'].includes(String(item.difficulty))
          ? String(item.difficulty)
          : difficulty,
        topic: String(item.topic || topic),
        stem: String(item.stem || '').trim(),
        points: Math.max(1, Number(item.points) || (qType === 'uraian' ? 20 : 10)),
        options_json: optionsJson,
        answer_key_json: answerKeyJson,
        rubric: item.rubric ? String(item.rubric) : null,
        explanation: item.explanation ? String(item.explanation) : null,
        needs_review: Boolean(item.needs_review),
        source: 'ai_gemini' as const,
      };
    });

    sendJson(res, 200, {
      questions: normalized.filter((q) => q.stem.length > 0),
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
