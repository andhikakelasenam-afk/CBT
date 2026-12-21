import React, { useState } from 'react';
import { ArrowLeft, AlertCircle, CheckCircle2, Eye, EyeOff, Lock, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

const HERO_IMG = '/src/assets/images/hero_cbt_students_1797811400713.jpg';

interface AuthViewProps {
  onBack: () => void;
  onSuccess: () => void;
  onOpenAudit: () => void;
}

export function AuthView({ onBack, onSuccess, onOpenAudit }: AuthViewProps) {
  const { supabaseReady, signIn, requestPasswordReset } = useAuth();
  const [mode, setMode] = useState<'login' | 'forgot'>('login');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    setSubmitting(true);

    try {
      if (mode === 'login') {
        await signIn(identifier, password);
        onSuccess();
      } else {
        await requestPasswordReset(identifier);
        setInfoMsg('Jika email tersebut terdaftar, tautan untuk membuat kata sandi baru akan dikirim ke kotak masuk Anda.');
        setMode('login');
        setPassword('');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memproses autentikasi.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F2F5F7] flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-4xl grid grid-cols-1 md:grid-cols-2 overflow-hidden rounded-3xl bg-white shadow-[0_20px_50px_rgba(29,41,57,0.08)]">
        <div className="relative flex flex-col justify-between bg-[#4FB3A2] p-8 text-white">
          <div>
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-white/90 hover:text-white cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Kembali ke Beranda</span>
            </button>

            <h1 className="mt-6 text-2xl sm:text-3xl font-bold leading-tight text-balance">
              CBT Cerdas Kelas 6 SD
            </h1>
            <p className="mt-2.5 text-sm text-white/90 leading-relaxed">
              Portal ujian berbasis komputer untuk Admin, Guru, dan Siswa dengan autentikasi Supabase dan hak akses sesuai peran.
            </p>
          </div>

          <div className="mt-6 overflow-hidden rounded-2xl bg-[#3B9687]/40">
            <img
              src={HERO_IMG}
              alt="Siswa Kelas 6 SD belajar dengan buku dan tablet"
              referrerPolicy="no-referrer"
              className="h-44 w-full object-cover object-right"
            />
          </div>

          <p className="mt-4 text-xs text-white/85">
            Akun siswa dibuat oleh Admin. Siswa masuk menggunakan kode siswa dan NISN sebagai kata sandi awal. Admin dan Guru masuk menggunakan email.
          </p>
        </div>

        <div className="p-8 sm:p-10 flex flex-col justify-center">
          <h2 className="text-xl font-bold text-[#1D2939]">
            {mode === 'login' ? 'Masuk ke Akun Sekolah' : 'Lupa Kata Sandi Admin/Guru'}
          </h2>
          <p className="mt-1 text-sm text-[#5B6778]">
            {mode === 'login'
              ? 'Admin/Guru: gunakan email. Siswa: gunakan kode siswa. Kata sandi awal siswa adalah NISN dan wajib diganti setelah masuk pertama kali.'
              : 'Masukkan email akun Admin atau Guru. Siswa yang lupa kata sandi perlu menghubungi Admin sekolah.'}
          </p>

          {!supabaseReady && (
            <div className="mt-5 rounded-xl bg-[#FFF7E6] border border-[#F6C422]/60 p-4 text-xs text-[#6B4E00] space-y-2">
              <div className="flex items-start gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[#9A6D00]" />
                <div>
                  <p className="font-semibold">Supabase belum terhubung</p>
                  <p className="mt-0.5 leading-relaxed">
                    Variabel <span className="font-mono">VITE_SUPABASE_URL</span> dan{' '}
                    <span className="font-mono">VITE_SUPABASE_ANON_KEY</span> belum diisi pada environment. Login tidak disimulasikan dengan data palsu.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenAudit}
                className="font-semibold underline hover:text-[#1D2939] cursor-pointer"
              >
                Lihat checklist konfigurasi & status audit
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="mt-4 flex items-start gap-2 rounded-xl bg-[#FFF0ED] border border-[#FA6D56]/40 p-3 text-xs text-[#B42318]">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {infoMsg && (
            <div className="mt-4 flex items-start gap-2 rounded-xl bg-[#EAF6F4] border border-[#4FB3A2]/50 p-3 text-xs text-[#1E5C53]">
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{infoMsg}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[#1D2939] mb-1.5" htmlFor="auth-identifier">
                {mode === 'login' ? 'Email Admin/Guru atau Kode Siswa' : 'Email Admin/Guru'}
              </label>
              <div className="relative">
                <User className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#7A8797]" />
                <input
                  id="auth-identifier"
                  type={mode === 'forgot' ? 'email' : 'text'}
                  autoComplete="username"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder={mode === 'login' ? 'Email atau kode siswa' : 'nama@sekolah.sch.id'}
                  className="w-full rounded-xl border border-[#E5EBF0] bg-white pl-10 pr-4 py-2.5 text-sm text-[#1D2939] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4FB3A2]"
                />
              </div>
            </div>

            {mode === 'login' && (
              <div>
                <label className="block text-xs font-semibold text-[#1D2939] mb-1.5" htmlFor="auth-password">
                  Kata Sandi
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#7A8797]" />
                  <input
                    id="auth-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Masukkan kata sandi"
                    className="w-full rounded-xl border border-[#E5EBF0] bg-white pl-10 pr-11 py-2.5 text-sm text-[#1D2939] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4FB3A2]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((visible) => !visible)}
                    aria-label={showPassword ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"}
                    aria-pressed={showPassword}
                    title={showPassword ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-[#7A8797] hover:text-[#1D2939] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4FB3A2] cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !supabaseReady}
              className="w-full rounded-xl bg-[#FA6D56] px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#E5553E] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {submitting ? 'Memproses...' : mode === 'login' ? 'Masuk ke Dashboard' : 'Kirim Tautan Reset'}
            </button>
          </form>

          {mode === 'login' && identifier.includes('@') && (
            <button
              type="button"
              onClick={() => {
                setMode('forgot');
                setErrorMsg(null);
                setInfoMsg(null);
              }}
              className="mt-3 text-xs font-semibold text-[#4A9187] hover:underline self-end cursor-pointer"
            >
              Lupa kata sandi?
            </button>
          )}
          {mode === 'login' && !identifier.includes('@') && identifier.trim() !== '' && (
            <p className="mt-3 text-xs text-[#5B6778] text-right">
              Siswa yang lupa kata sandi silakan menghubungi Admin sekolah.
            </p>
          )}
          {mode === 'forgot' && (
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setErrorMsg(null);
                setInfoMsg(null);
              }}
              className="mt-3 text-xs font-semibold text-[#4A9187] hover:underline self-center cursor-pointer"
            >
              Kembali ke Masuk
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
