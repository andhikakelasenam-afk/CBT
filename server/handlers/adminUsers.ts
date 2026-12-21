import { z } from 'zod';
import { readJsonBody, sendJson, setSecurityHeaders, type ApiRequest, type ApiResponse } from '../lib/http.js';
import { createAdminSupabaseClient, HttpAuthError, requireAuth } from '../lib/supabase.js';

const CreateUserSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(8, 'Kata sandi minimal 8 karakter.').max(100),
  fullName: z.string().trim().min(2).max(120),
  role: z.enum(['admin', 'guru', 'siswa']),
  nisnNip: z.string().trim().max(40).optional().nullable(),
  classId: z.string().uuid().optional().nullable(),
});

const UpdateUserSchema = z.object({
  userId: z.string().uuid(),
  fullName: z.string().trim().min(2).max(120).optional(),
  role: z.enum(['admin', 'guru', 'siswa']).optional(),
  nisnNip: z.string().trim().max(40).optional().nullable(),
  classId: z.string().uuid().optional().nullable(),
  isActive: z.boolean().optional(),
});

export async function handleAdminUsers(req: ApiRequest, res: ApiResponse) {
  setSecurityHeaders(req, res);
  if (req.method === 'OPTIONS') {
    sendJson(res, 204, {});
    return;
  }

  try {
    const auth = await requireAuth(req, ['admin']);

    if (req.method === 'GET') {
      const { data, error } = await auth.userClient
        .from('profiles')
        .select('id, email, full_name, role, nisn_nip, class_id, is_active, created_at')
        .order('created_at', { ascending: false });

      if (error) {
        sendJson(res, 500, { error: 'Gagal memuat daftar pengguna.' });
        return;
      }
      sendJson(res, 200, { users: data || [] });
      return;
    }

    if (req.method === 'POST') {
      const rawBody = await readJsonBody(req);
      const parsed = CreateUserSchema.safeParse(rawBody);
      if (!parsed.success) {
        sendJson(res, 400, {
          error: 'Data akun baru tidak valid.',
          details: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      let adminClient;
      try {
        adminClient = createAdminSupabaseClient();
      } catch {
        sendJson(res, 503, {
          error:
            'SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi pada server. Tambahkan variabel tersebut di Vercel / Secrets agar Admin dapat membuat akun baru langsung.',
        });
        return;
      }

      const { email, password, fullName, role, nisnNip, classId } = parsed.data;
      const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName },
      });

      if (createErr || !created.user) {
        sendJson(res, 400, { error: createErr?.message || 'Gagal membuat akun di Supabase Auth.' });
        return;
      }

      const { data: profile, error: profErr } = await adminClient
        .from('profiles')
        .upsert(
          {
            id: created.user.id,
            email,
            full_name: fullName,
            role,
            nisn_nip: nisnNip || null,
            class_id: classId || null,
            is_active: true,
          },
          { onConflict: 'id' },
        )
        .select('id, email, full_name, role, nisn_nip, class_id, is_active, created_at')
        .single();

      if (profErr) {
        sendJson(res, 500, { error: 'Akun Auth terbuat, tetapi gagal menyimpan profil role.' });
        return;
      }

      await auth.userClient.from('audit_logs').insert({
        actor_id: auth.userId,
        action: 'create_user',
        entity_type: 'profile',
        entity_id: created.user.id,
        details_json: { role, email },
      });

      sendJson(res, 201, { user: profile });
      return;
    }

    if (req.method === 'PATCH') {
      const rawBody = await readJsonBody(req);
      const parsed = UpdateUserSchema.safeParse(rawBody);
      if (!parsed.success) {
        sendJson(res, 400, { error: 'Data pembaruan pengguna tidak valid.' });
        return;
      }

      const { userId, fullName, role, nisnNip, classId, isActive } = parsed.data;
      const updates: Record<string, unknown> = {};
      if (fullName !== undefined) updates.full_name = fullName;
      if (role !== undefined) updates.role = role;
      if (nisnNip !== undefined) updates.nisn_nip = nisnNip;
      if (classId !== undefined) updates.class_id = classId;
      if (isActive !== undefined) updates.is_active = isActive;

      // Cegah Admin menonaktifkan atau menurunkan role akunnya sendiri secara tidak sengaja
      if (userId === auth.userId && (isActive === false || (role && role !== 'admin'))) {
        sendJson(res, 400, { error: 'Anda tidak dapat menurunkan peran atau menonaktifkan akun Admin sendiri.' });
        return;
      }

      const { data: updated, error: updateErr } = await auth.userClient
        .from('profiles')
        .update(updates)
        .eq('id', userId)
        .select('id, email, full_name, role, nisn_nip, class_id, is_active, created_at')
        .single();

      if (updateErr) {
        sendJson(res, 500, { error: 'Gagal memperbarui profil pengguna.' });
        return;
      }

      await auth.userClient.from('audit_logs').insert({
        actor_id: auth.userId,
        action: 'update_user',
        entity_type: 'profile',
        entity_id: userId,
        details_json: updates,
      });

      sendJson(res, 200, { user: updated });
      return;
    }

    sendJson(res, 405, { error: 'Metode tidak diizinkan.' });
  } catch (err) {
    if (err instanceof HttpAuthError) {
      sendJson(res, err.status, { error: err.message });
      return;
    }
    sendJson(res, 500, { error: 'Terjadi kesalahan saat mengelola akun pengguna.' });
  }
}
