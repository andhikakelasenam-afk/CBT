import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Eye, EyeOff, Lock } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface PasswordRecoveryViewProps {
  requiredChange?: boolean;
}

export function PasswordRecoveryView({ requiredChange = false }: PasswordRecoveryViewProps) {
  const { updatePassword, finishPasswordRecovery } = useAuth();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMsg(null);
    if (password !== confirmation) {
      setErrorMsg('Konfirmasi kata sandi belum sama.');
      return;
    }
    setSubmitting(true);
    try {
      await updatePassword(password);
      finishPasswordRecovery();
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'Gagal memperbarui kata sandi.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F2F5F7] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-3xl bg-white p-8 shadow-[0_20px_50px_rgba(29,41,57,0.08)]">
        <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EAF6F4] text-[#247A6D]">
          <Lock className="h-6 w-6" />
        </div>
        <h1 className="text-xl font-bold text-[#1D2939]">
          {requiredChange ? 'Ganti Kata Sandi Awal' : 'Buat Kata Sandi Baru'}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[#5B6778]">
          {requiredChange
            ? 'Demi keamanan akun, kata sandi awal yang menggunakan NISN harus diganti sebelum siswa dapat membuka halaman ujian. Gunakan minimal 8 karakter.'
            : 'Buat kata sandi baru untuk akun Anda. Gunakan minimal 8 karakter dan simpan di tempat aman.'}
        </p>

        {errorMsg && (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-[#FA6D56]/40 bg-[#FFF0ED] p-3 text-xs text-[#B42318]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#1D2939]" htmlFor="new-password">
              Kata Sandi Baru
            </label>
            <div className="relative">
              <input
                id="new-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                required
                minLength={8}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="w-full rounded-xl border border-[#E5EBF0] px-4 py-3 pr-12 text-sm text-[#1D2939] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4FB3A2]"
              />
              <button
                type="button"
                onClick={() => setShowPassword((visible) => !visible)}
                aria-label={showPassword ? 'Sembunyikan kata sandi baru' : 'Tampilkan kata sandi baru'}
                aria-pressed={showPassword}
                title={showPassword ? 'Sembunyikan kata sandi baru' : 'Tampilkan kata sandi baru'}
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-[#7A8797] hover:text-[#1D2939] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4FB3A2]"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#1D2939]" htmlFor="confirm-password">
              Ulangi Kata Sandi Baru
            </label>
            <div className="relative">
              <input
                id="confirm-password"
                type={showConfirmation ? 'text' : 'password'}
                autoComplete="new-password"
                required
                minLength={8}
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
                className="w-full rounded-xl border border-[#E5EBF0] px-4 py-3 pr-12 text-sm text-[#1D2939] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4FB3A2]"
              />
              <button
                type="button"
                onClick={() => setShowConfirmation((visible) => !visible)}
                aria-label={showConfirmation ? 'Sembunyikan konfirmasi kata sandi' : 'Tampilkan konfirmasi kata sandi'}
                aria-pressed={showConfirmation}
                title={showConfirmation ? 'Sembunyikan konfirmasi kata sandi' : 'Tampilkan konfirmasi kata sandi'}
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-[#7A8797] hover:text-[#1D2939] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4FB3A2]"
              >
                {showConfirmation ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
          <button
            type="submit"
            disabled={submitting || password.length < 8 || confirmation.length < 8}
            className="w-full rounded-xl bg-[#FA6D56] px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#E5553E] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? 'Menyimpan...' : 'Simpan Kata Sandi Baru'}
          </button>
        </form>
        <div className="mt-5 flex items-center gap-2 text-xs text-[#247A6D]">
          <CheckCircle2 className="h-4 w-4" />
          <span>Setelah tersimpan, Anda dapat melanjutkan ke dashboard CBT.</span>
        </div>
      </div>
    </div>
  );
}
