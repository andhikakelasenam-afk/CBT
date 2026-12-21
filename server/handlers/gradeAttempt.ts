import { z } from 'zod';
import { readJsonBody, sendJson, setSecurityHeaders, type ApiRequest, type ApiResponse } from '../lib/http.js';
import { HttpAuthError, requireAuth } from '../lib/supabase.js';

const ManualGradeSchema = z.object({
  attemptId: z.string().uuid(),
  answerId: z.string().uuid(),
  scoreAwarded: z.number().min(0).max(200),
  teacherFeedback: z.string().max(2000).optional().default(''),
});

export async function handleGradeAttempt(req: ApiRequest, res: ApiResponse) {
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
    const auth = await requireAuth(req, ['admin', 'guru']);
    const rawBody = await readJsonBody(req);
    const parsed = ManualGradeSchema.safeParse(rawBody);
    if (!parsed.success) {
      sendJson(res, 400, { error: 'Data penilaian manual tidak valid.' });
      return;
    }

    const { attemptId, answerId, scoreAwarded, teacherFeedback } = parsed.data;

    // Verifikasi jawaban milik attempt & baca max_points
    const { data: answerRow, error: fetchErr } = await auth.userClient
      .from('exam_answers')
      .select('id, attempt_id, max_points')
      .eq('id', answerId)
      .eq('attempt_id', attemptId)
      .single();

    if (fetchErr || !answerRow) {
      sendJson(res, 404, { error: 'Data jawaban siswa tidak ditemukan.' });
      return;
    }

    const clampedScore = Math.max(0, Math.min(Number(answerRow.max_points) || 100, scoreAwarded));

    const { error: updateErr } = await auth.userClient
      .from('exam_answers')
      .update({
        score_awarded: clampedScore,
        teacher_feedback: teacherFeedback.trim() || null,
        is_correct: clampedScore >= Number(answerRow.max_points || 10) * 0.6,
        graded_by: auth.userId,
        graded_at: new Date().toISOString(),
      })
      .eq('id', answerId);

    if (updateErr) {
      sendJson(res, 500, { error: 'Gagal menyimpan skor koreksi guru.' });
      return;
    }

    const { data: recalculated, error: rpcErr } = await auth.userClient.rpc('recalculate_attempt_score', {
      p_attempt_id: attemptId,
    });

    if (rpcErr) {
      sendJson(res, 500, { error: 'Skor tersimpan, namun gagal menghitung ulang nilai akhir ujian.' });
      return;
    }

    await auth.userClient.from('audit_logs').insert({
      actor_id: auth.userId,
      action: 'manual_grade',
      entity_type: 'exam_answer',
      entity_id: answerId,
      details_json: { attempt_id: attemptId, score_awarded: clampedScore },
    });

    sendJson(res, 200, { attempt: recalculated, scoreAwarded: clampedScore });
  } catch (err) {
    if (err instanceof HttpAuthError) {
      sendJson(res, err.status, { error: err.message });
      return;
    }
    sendJson(res, 500, { error: 'Terjadi kesalahan saat menyimpan penilaian manual.' });
  }
}
