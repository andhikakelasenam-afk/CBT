import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, KeyRound, Plus } from 'lucide-react';
import type { ClassItem, Profile, UserRole } from '../types/cbt';
import { adminCreateUser, adminResetStudentPassword, adminUpdateUser } from '../lib/api';
import { supabase } from '../lib/supabase';
import { ROLE_LABELS } from '../lib/utils';

export function UsersAndClassesModule() {
  const [users, setUsers] = useState<Profile[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [resettingUserId, setResettingUserId] = useState<string | null>(null);

  // Create user form
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('siswa');
  const [nisnNip, setNisnNip] = useState('');
  const [classId, setClassId] = useState('');
  const [creating, setCreating] = useState(false);

  const loadData = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [uRes, cRes] = await Promise.all([
        supabase
          .from('profiles')
          .select('id, email, username, full_name, role, nisn_nip, class_id, avatar_url, is_active, must_change_password, created_at')
          .order('created_at', { ascending: false }),
        supabase.from('classes').select('*').order('name'),
      ]);
      if (uRes.error) throw uRes.error;
      if (cRes.error) throw cRes.error;
      setUsers((uRes.data || []) as Profile[]);
      setClasses((cRes.data || []) as ClassItem[]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat daftar pengguna.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      if (role === 'siswa') {
        await adminCreateUser({
          fullName: fullName.trim(),
          role,
          username: username.trim().toLowerCase(),
          nisnNip: nisnNip.trim(),
          classId: classId || null,
        });
      } else {
        await adminCreateUser({
          fullName: fullName.trim(),
          role,
          email: email.trim(),
          password,
          nisnNip: nisnNip.trim() || null,
          classId: classId || null,
        });
      }
      setFullName('');
      setEmail('');
      setUsername('');
      setPassword('');
      setNisnNip('');
      setClassId('');
      setSuccessMsg(
        role === 'siswa'
          ? 'Akun siswa berhasil dibuat. Berikan kode siswa dan NISN sebagai kata sandi awal kepada siswa.'
          : 'Akun pengguna baru berhasil dibuat.',
      );
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat akun baru.');
    } finally {
      setCreating(false);
    }
  };

  const handleResetStudentPassword = async (student: Profile) => {
    const confirmed = window.confirm(
      `Reset kata sandi ${student.full_name}? Kata sandi sementara akan dikembalikan ke NISN. Siswa wajib menggantinya setelah masuk berikutnya.`,
    );
    if (!confirmed) return;

    setResettingUserId(student.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const result = await adminResetStudentPassword(student.id);
      setSuccessMsg(`${student.full_name}: ${result.message} Berikan NISN sementara kepada siswa secara pribadi.`);
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mereset kata sandi siswa.');
    } finally {
      setResettingUserId(null);
    }
  };

  const handleRoleChange = async (userId: string, nextRole: UserRole) => {
    setErrorMsg(null);
    try {
      await adminUpdateUser({ userId, role: nextRole });
      setSuccessMsg('Peran akun berhasil diperbarui.');
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengubah peran.');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-[#1D2939]">Manajemen Pengguna & Peran</h1>
        <p className="mt-1 text-sm text-[#5B6778]">
          Admin membuat akun siswa menggunakan kode login dan NISN. Akun Guru dan Admin tetap menggunakan email.
        </p>
      </div>

      {errorMsg && (
        <div className="flex items-start gap-2 rounded-2xl bg-[#FFF0ED] border border-[#FA6D56]/40 p-4 text-xs text-[#B42318]">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}
      {successMsg && (
        <div className="flex items-start gap-2 rounded-2xl bg-[#EAF6F4] border border-[#4FB3A2]/50 p-4 text-xs text-[#1E5C53]">
          <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{successMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleCreateUser}
          className="lg:col-span-4 rounded-3xl bg-white border border-[#E5EBF0] p-6 space-y-3.5"
        >
          <h2 className="text-sm font-bold text-[#1D2939] flex items-center gap-2">
            <Plus className="h-4 w-4 text-[#FA6D56]" />
            <span>Tambah Akun Baru</span>
          </h2>

          <input
            type="text"
            required
            minLength={2}
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Nama lengkap"
            className="w-full rounded-xl border border-[#E5EBF0] px-3 py-2 text-xs"
          />

          <select
            value={role}
            onChange={(e) => setRole(e.target.value as UserRole)}
            className="w-full rounded-xl border border-[#E5EBF0] bg-white px-2.5 py-2 text-xs"
          >
            <option value="siswa">Siswa</option>
            <option value="guru">Guru</option>
            <option value="admin">Admin</option>
          </select>

          {role === 'siswa' ? (
            <>
              <input
                type="text"
                required
                minLength={3}
                maxLength={32}
                pattern="[A-Za-z0-9][A-Za-z0-9._-]{2,31}"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Kode siswa (mis. SISWA001)"
                autoComplete="off"
                className="w-full rounded-xl border border-[#E5EBF0] px-3 py-2 text-xs"
              />
              <input
                type="text"
                required
                minLength={10}
                maxLength={10}
                pattern="[0-9]{10}"
                inputMode="numeric"
                value={nisnNip}
                onChange={(e) => setNisnNip(e.target.value.replace(/\D/g, '').slice(0, 10))}
                placeholder="NISN (10 angka)"
                autoComplete="off"
                className="w-full rounded-xl border border-[#E5EBF0] px-3 py-2 text-xs font-mono"
              />
              <div className="rounded-xl border border-[#F6C422]/50 bg-[#FFF7E6] p-3 text-[11px] leading-relaxed text-[#6B4E00]">
                Kata sandi awal siswa otomatis menggunakan NISN. Setelah berhasil masuk pertama kali, siswa wajib membuat kata sandi baru.
              </div>
            </>
          ) : (
            <>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email sekolah"
                className="w-full rounded-xl border border-[#E5EBF0] px-3 py-2 text-xs"
              />
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Kata sandi (min. 8 karakter)"
                className="w-full rounded-xl border border-[#E5EBF0] px-3 py-2 text-xs"
              />
              <input
                type="text"
                value={nisnNip}
                onChange={(e) => setNisnNip(e.target.value)}
                placeholder="NIP (opsional)"
                className="w-full rounded-xl border border-[#E5EBF0] px-3 py-2 text-xs font-mono"
              />
            </>
          )}

          <select
            value={classId}
            onChange={(e) => setClassId(e.target.value)}
            className="w-full rounded-xl border border-[#E5EBF0] bg-white px-2.5 py-2 text-xs"
          >
            <option value="">Tanpa kelas khusus</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <button
            type="submit"
            disabled={creating}
            className="w-full rounded-xl bg-[#FA6D56] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#E5553E] disabled:opacity-50 cursor-pointer"
          >
            {creating ? 'Membuat akun...' : 'Buat Akun'}
          </button>
        </form>

        <div className="lg:col-span-8 overflow-x-auto rounded-3xl bg-white border border-[#E5EBF0]">
          <table className="w-full text-left border-collapse min-w-[760px]">
            <thead>
              <tr className="border-b border-[#E5EBF0] bg-[#F8FAFC] text-xs font-semibold text-[#5B6778]">
                <th className="py-3 px-4">Nama & Login</th>
                <th className="py-3 px-4">NISN / NIP</th>
                <th className="py-3 px-4">Peran</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2F6] text-xs">
              {loading ? (
                <tr>
                  <td colSpan={5} className="p-6 text-center text-[#5B6778]">
                    Memuat pengguna...
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-8 text-center text-[#5B6778]">
                    Belum ada data pengguna.
                  </td>
                </tr>
              ) : (
                users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-3 px-4">
                      <p className="font-semibold text-[#1D2939]">{u.full_name}</p>
                      <p className="text-[11px] text-[#5B6778]">
                        {u.username ? `Kode: ${u.username}` : u.email || '—'}
                      </p>
                    </td>
                    <td className="py-3 px-4 font-mono text-[#5B6778]">{u.nisn_nip || '—'}</td>
                    <td className="py-3 px-4">
                      <select
                        value={u.role}
                        onChange={(e) => void handleRoleChange(u.id, e.target.value as UserRole)}
                        className="rounded-lg border border-[#E5EBF0] bg-white px-2 py-1 text-xs"
                        aria-label={`Ubah peran ${u.full_name}`}
                      >
                        {(Object.keys(ROLE_LABELS) as UserRole[]).map((r) => (
                          <option key={r} value={r}>
                            {ROLE_LABELS[r]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-3 px-4 font-semibold">
                      <div>
                        <p className={u.is_active ? 'font-semibold text-[#1E6B5E]' : 'font-semibold text-[#B42318]'}>
                          {u.is_active ? 'Aktif' : 'Nonaktif'}
                        </p>
                        {u.role === 'siswa' && u.must_change_password && (
                          <p className="mt-1 text-[10px] font-medium text-[#9A6D00]">Wajib ganti sandi</p>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      {u.role === 'siswa' ? (
                        <button
                          type="button"
                          onClick={() => void handleResetStudentPassword(u)}
                          disabled={resettingUserId !== null}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5EBF0] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#344054] hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-50"
                          aria-label={`Reset password siswa ${u.full_name}`}
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          {resettingUserId === u.id ? 'Mereset...' : 'Reset Password'}
                        </button>
                      ) : (
                        <span className="text-[#98A2B3]">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
