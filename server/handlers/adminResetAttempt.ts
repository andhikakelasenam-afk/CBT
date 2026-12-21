import { z } from 'zod';
import { readJsonBody, sendJson, setSecurityHeaders, type ApiRequest, type ApiResponse } from '../lib/http.js';
import { HttpAuthError, requireAuth } from '../lib/supabase.js';

const ResetActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('reset'), attemptId: z.string().uuid() }),
  z.object({ action: z.literal('undo'), resetId: z.string().uuid() }),
  z.object({ action: z.literal('delete'), resetId: z.string().uuid() }),
]);

export async function handleAdminResetAttempt(req: ApiRequest, res: ApiResponse) {
  setSecurityHeaders(req, res);

  if (req.method === 'OPTIONS') {
    sendJson(res, 204, {});
    return;
  }

  try {
    const auth = await requireAuth(req, ['admin']);

    if (req.method === 'GET') {
      const { data, error } = await auth.userClient.rpc('admin_list_recent_attempt_resets');
      if (error) {
        sendJson(res, 500, { error: 'Gagal memuat daftar reset yang masih dapat dibatalkan.' });
        return;
      }
      sendJson(res, 200, { resets: data || [] });
      return;
    }

    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Metode tidak diizinkan.' });
      return;
    }

    const rawBody = await readJsonBody(req);
    const parsed = ResetActionSchema.safeParse(rawBody);
    if (!parsed.success) {
      sendJson(res, 400, { error: 'Permintaan reset ujian tidak valid.' });
      return;
    }

    if (parsed.data.action === 'reset') {
      const { data, error } = await auth.userClient.rpc('admin_reset_exam_attempt', {
        p_attempt_id: parsed.data.attemptId,
      });
      if (error) {
        sendJson(res, 400, { error: error.message || 'Gagal mereset ujian siswa.' });
        return;
      }
      sendJson(res, 200, { result: data });
      return;
    }

    if (parsed.data.action === 'undo') {
      const { data, error } = await auth.userClient.rpc('admin_undo_exam_attempt_reset', {
        p_reset_id: parsed.data.resetId,
      });
      if (error) {
        sendJson(res, 409, { error: error.message || 'Gagal membatalkan reset ujian.' });
        return;
      }
      sendJson(res, 200, { result: data });
      return;
    }

    const { data, error } = await auth.userClient.rpc('admin_delete_exam_attempt_reset', {
      p_reset_id: parsed.data.resetId,
    });
    if (error) {
      sendJson(res, 409, { error: error.message || 'Gagal menghapus cadangan Undo.' });
      return;
    }
    sendJson(res, 200, { result: data });
  } catch (err) {
    if (err instanceof HttpAuthError) {
      sendJson(res, err.status, { error: err.message });
      return;
    }
    sendJson(res, 500, { error: 'Terjadi kesalahan saat memproses reset ujian.' });
  }
}
