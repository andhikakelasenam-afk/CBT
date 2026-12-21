import { z } from 'zod';
import { readJsonBody, sendJson, setSecurityHeaders, type ApiRequest, type ApiResponse } from '../lib/http.js';
import { createAdminSupabaseClient, HttpAuthError, requireAuth } from '../lib/supabase.js';

const StudentCreateUserSchema = z.object({
  role: z.literal('siswa'),
  username: z.string().trim().toLowerCase().regex(
    /^[a-z0-9][a-z0-9._-]{2,31}$/,
    'Kode siswa harus 3–32 karakter dan hanya berisi huruf, angka, titik, garis bawah, atau tanda hubung.',
  ),
  nisnNip: z.string().trim().regex(/^\d{10}$/, 'NISN harus terdiri dari tepat 10 angka.'),
  fullName: z.string().trim().min(2).max(120),
  classId: z.string().uuid().optional().nullable(),
});

const StaffCreateUserSchema = z.object({
  role: z.enum(['admin', 'guru']),
  email: z.string().trim().email(),
  password: z.string().min(8, 'Kata sandi minimal 8 karakter.').max(100),
  fullName: z.string().trim().min(2).max(120),
  nisnNip: z.string().trim().max(40).optional().nullable(),
  classId: z.string().uuid().optional().nullable(),
});

const CreateUserSchema = z.discriminatedUnion('role', [
  StudentCreateUserSchema,
  StaffCreateUserSchema,
]);

const ResetStudentPasswordSchema = z.object({
  action: z.literal('reset_student_password'),
  userId: z.string().uuid(),
}).strict();

const DeleteStudentSchema = z.object({
  action: z.literal('delete_student'),
  userId: z.string().uuid(),
  confirmation: z.literal('HAPUS'),
}).strict();

const DeleteAllStudentsSchema = z.object({
  action: z.literal('delete_all_students'),
  confirmation: z.literal('HAPUS SEMUA SISWA'),
}).strict();

const DeleteUsersSchema = z.discriminatedUnion('action', [
  DeleteStudentSchema,
  DeleteAllStudentsSchema,
]);

const UpdateUserSchema = z.object({
  userId: z.string().uuid(),
  fullName: z.string().trim().min(2).max(120).optional(),
  role: z.enum(['admin', 'guru', 'siswa']).optional(),
  nisnNip: z.string().trim().max(40).optional().nullable(),
  classId: z.string().uuid().optional().nullable(),
  isActive: z.boolean().optional(),
}).strict();

const AdminUserPatchSchema = z.union([
  ResetStudentPasswordSchema,
  UpdateUserSchema,
]);

const STUDENT_AUTH_DOMAIN = 'siswa.cbt.invalid';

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
        .select('id, email, username, full_name, role, nisn_nip, class_id, is_active, must_change_password, created_at')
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

      const { fullName, role, nisnNip, classId } = parsed.data;
      const isStudent = role === 'siswa';
      const username = isStudent ? parsed.data.username : null;
      // Supabase Auth requires an email or phone for password login.
      // Student aliases use a reserved, non-deliverable domain and are never shown in the UI.
      const email = isStudent ? `${username}@${STUDENT_AUTH_DOMAIN}` : parsed.data.email;
      const password = isStudent ? nisnNip : parsed.data.password;

      const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName },
      });

      if (createErr || !created.user) {
        const message = createErr?.message || '';
        sendJson(res, 400, {
          error: /already|registered|duplicate/i.test(message)
            ? isStudent ? 'Kode siswa sudah digunakan. Gunakan kode yang berbeda.' : 'Email sudah terdaftar.'
            : 'Gagal membuat akun di Supabase Auth. Periksa data akun dan konfigurasi Supabase.',
        });
        return;
      }

      const { data: profile, error: profErr } = await adminClient
        .from('profiles')
        .upsert(
          {
            id: created.user.id,
            email: isStudent ? null : email,
            username,
            full_name: fullName,
            role,
            nisn_nip: nisnNip || null,
            class_id: classId || null,
            is_active: true,
            must_change_password: isStudent,
          },
          { onConflict: 'id' },
        )
        .select('id, email, username, full_name, role, nisn_nip, class_id, is_active, must_change_password, created_at')
        .single();

      if (profErr) {
        // Avoid leaving an Auth user without a matching profile.
        await adminClient.auth.admin.deleteUser(created.user.id);
        sendJson(res, 500, { error: 'Gagal menyimpan profil akun. Akun Auth yang baru dibuat telah dibatalkan.' });
        return;
      }

      await auth.userClient.from('audit_logs').insert({
        actor_id: auth.userId,
        action: 'create_user',
        entity_type: 'profile',
        entity_id: created.user.id,
        details_json: isStudent ? { role, username } : { role, email },
      });

      sendJson(res, 201, { user: profile });
      return;
    }

    if (req.method === 'DELETE') {
      const rawBody = await readJsonBody(req);
      const parsed = DeleteUsersSchema.safeParse(rawBody);
      if (!parsed.success) {
        sendJson(res, 400, { error: 'Konfirmasi penghapusan tidak valid.' });
        return;
      }

      let adminClient;
      try {
        adminClient = createAdminSupabaseClient();
      } catch {
        sendJson(res, 503, {
          error: 'Layanan Admin Supabase belum dikonfigurasi di server. Hubungi pengelola aplikasi.',
        });
        return;
      }

      if (parsed.data.action === 'delete_student') {
        const { userId } = parsed.data;
        if (userId === auth.userId) {
          sendJson(res, 400, { error: 'Akun Admin yang sedang digunakan tidak dapat dihapus.' });
          return;
        }

        const { data: student, error: studentError } = await adminClient
          .from('profiles')
          .select('id, full_name, username, role')
          .eq('id', userId)
          .maybeSingle();

        if (studentError || !student) {
          sendJson(res, 404, { error: 'Akun siswa tidak ditemukan.' });
          return;
        }
        if (student.role !== 'siswa') {
          sendJson(res, 400, { error: 'Penghapusan melalui fitur ini hanya berlaku untuk akun siswa.' });
          return;
        }

        const { count: attemptCount } = await adminClient
          .from('exam_attempts')
          .select('id', { count: 'exact', head: true })
          .eq('student_id', userId);

        const { error: deleteError } = await adminClient.auth.admin.deleteUser(userId);
        if (deleteError) {
          console.error('Admin failed to delete student Auth user:', {
            userId,
            code: deleteError.code,
          });
          sendJson(res, 500, {
            error: `Akun ${student.full_name} gagal dihapus. Pastikan akun tidak memiliki file yang dimiliki di Supabase Storage, lalu coba kembali.`,
          });
          return;
        }

        const { error: auditError } = await auth.userClient.from('audit_logs').insert({
          actor_id: auth.userId,
          action: 'admin_delete_student',
          entity_type: 'profile',
          entity_id: userId,
          details_json: {
            full_name: student.full_name,
            username: student.username,
            deleted_exam_attempts: attemptCount || 0,
          },
        });
        if (auditError) {
          console.error('Student was deleted but audit log could not be written:', auditError.code);
        }

        sendJson(res, 200, {
          deleted: true,
          deletedAttempts: attemptCount || 0,
          auditLogged: !auditError,
          message: 'Akun siswa beserta riwayat ujian dan jawabannya berhasil dihapus permanen.',
        });
        return;
      }

      const { data: students, error: studentsError } = await adminClient
        .from('profiles')
        .select('id, full_name, username')
        .eq('role', 'siswa')
        .order('created_at', { ascending: true });

      if (studentsError) {
        sendJson(res, 500, { error: 'Daftar siswa gagal dimuat. Tidak ada akun yang dihapus.' });
        return;
      }

      const deletedStudents: Array<{ id: string; fullName: string }> = [];
      const failures: Array<{ fullName: string; reason: string }> = [];

      // Process small batches to avoid overwhelming Supabase Auth.
      for (let index = 0; index < (students || []).length; index += 10) {
        const batch = (students || []).slice(index, index + 10);
        const results = await Promise.all(batch.map(async (student) => {
          if (student.id === auth.userId) {
            return { student, error: 'Akun Admin yang sedang digunakan dilindungi.' };
          }
          const { error } = await adminClient.auth.admin.deleteUser(student.id);
          return { student, error: error ? 'Supabase Auth menolak penghapusan akun.' : null };
        }));

        for (const result of results) {
          if (result.error) {
            failures.push({ fullName: result.student.full_name, reason: result.error });
          } else {
            deletedStudents.push({ id: result.student.id, fullName: result.student.full_name });
          }
        }
      }

      let auditLogged = true;
      if (deletedStudents.length > 0) {
        const { error: auditError } = await auth.userClient.from('audit_logs').insert({
          actor_id: auth.userId,
          action: 'admin_delete_all_students',
          entity_type: 'student_accounts',
          entity_id: null,
          details_json: {
            deleted_count: deletedStudents.length,
            failed_count: failures.length,
            deleted_student_ids: deletedStudents.map((student) => student.id),
          },
        });
        auditLogged = !auditError;
        if (auditError) {
          console.error('Bulk student deletion completed but audit log could not be written:', auditError.code);
        }
      }

      sendJson(res, 200, {
        deletedCount: deletedStudents.length,
        failedCount: failures.length,
        deletedNames: deletedStudents.map((student) => student.fullName),
        failures,
        auditLogged,
        message: failures.length === 0
          ? 'Semua akun siswa dan riwayat ujiannya berhasil dihapus.'
          : 'Sebagian akun siswa berhasil dihapus. Periksa daftar akun yang gagal.',
      });
      return;
    }

    if (req.method === 'PATCH') {
      const rawBody = await readJsonBody(req);
      const parsed = AdminUserPatchSchema.safeParse(rawBody);
      if (!parsed.success) {
        sendJson(res, 400, { error: 'Data pembaruan pengguna tidak valid.' });
        return;
      }

      if ('action' in parsed.data && parsed.data.action === 'reset_student_password') {
        let adminClient;
        try {
          adminClient = createAdminSupabaseClient();
        } catch {
          sendJson(res, 503, {
            error: 'Layanan Admin Supabase belum dikonfigurasi di server. Hubungi pengelola aplikasi.',
          });
          return;
        }

        const { userId } = parsed.data;
        const { data: student, error: studentError } = await adminClient
          .from('profiles')
          .select('id, username, role, nisn_nip, is_active')
          .eq('id', userId)
          .maybeSingle();

        if (studentError || !student) {
          sendJson(res, 404, { error: 'Akun siswa tidak ditemukan.' });
          return;
        }
        if (student.role !== 'siswa') {
          sendJson(res, 400, { error: 'Reset password melalui fitur ini hanya berlaku untuk akun siswa.' });
          return;
        }
        if (!student.username || !/^\d{10}$/.test(student.nisn_nip || '')) {
          sendJson(res, 400, { error: 'Data kode siswa atau NISN belum lengkap. Perbarui data siswa terlebih dahulu.' });
          return;
        }

        const { error: passwordError } = await adminClient.auth.admin.updateUserById(
          userId,
          { password: student.nisn_nip },
        );

        if (passwordError) {
          sendJson(res, 500, { error: 'Supabase gagal mengatur ulang kata sandi siswa. Coba kembali.' });
          return;
        }

        // The Auth password-change trigger clears this flag; set it again after the
        // admin reset so the student must replace the temporary NISN password.
        const { error: flagError } = await adminClient
          .from('profiles')
          .update({ must_change_password: true })
          .eq('id', userId);

        if (flagError) {
          console.error('Password reset succeeded but first-login flag update failed:', {
            userId,
            code: flagError.code,
          });
          sendJson(res, 500, {
            error: 'Kata sandi sementara sudah diatur ulang, tetapi status wajib ganti kata sandi belum tersimpan. Hubungi pengelola aplikasi sebelum siswa masuk.',
          });
          return;
        }

        await auth.userClient.from('audit_logs').insert({
          actor_id: auth.userId,
          action: 'reset_student_password',
          entity_type: 'profile',
          entity_id: userId,
          details_json: { username: student.username, temporary_password: 'nisn' },
        });

        sendJson(res, 200, {
          message: 'Kata sandi siswa berhasil direset ke NISN. Siswa wajib menggantinya saat masuk berikutnya.',
        });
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
        .select('id, email, username, full_name, role, nisn_nip, class_id, is_active, must_change_password, created_at')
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
