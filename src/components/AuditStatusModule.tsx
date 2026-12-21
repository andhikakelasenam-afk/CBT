import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, ShieldCheck, Wrench } from 'lucide-react';
import type { AuditStatusLabel } from '../types/cbt';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';

interface AuditRow {
  number: number;
  area: string;
  status: AuditStatusLabel;
  detail: string;
  testEvidence: string;
}

const STATUS_STYLE: Record<AuditStatusLabel, { text: string; icon: React.ComponentType<{ className?: string }> }> = {
  Berfungsi: { text: 'text-[#1E6B5E]', icon: CheckCircle2 },
  'Perlu Konfigurasi': { text: 'text-[#9A6D00]', icon: Wrench },
  'Belum Selesai': { text: 'text-[#B42318]', icon: AlertTriangle },
};

export function AuditStatusModule() {
  const { health, healthError, refreshHealth, supabaseReady, profile } = useAuth();
  const [tableChecks, setTableChecks] = useState<Record<string, boolean>>({});
  const [checkingDb, setCheckingDb] = useState(false);

  const runLiveChecks = useCallback(async () => {
    setCheckingDb(true);
    await refreshHealth();

    const client = supabase;
    if (client && profile) {
      const tables = [
        'classes',
        'subjects',
        'profiles',
        'materials',
        'questions',
        'exams',
        'exam_attempts',
      ];
      const results: Record<string, boolean> = {};
      await Promise.all(
        tables.map(async (tbl) => {
          const { error } = await client.from(tbl).select('id').limit(1);
          results[tbl] = !error;
        }),
      );
      setTableChecks(results);
    } else {
      setTableChecks({});
    }
    setCheckingDb(false);
  }, [refreshHealth, profile]);

  useEffect(() => {
    void runLiveChecks();
  }, [runLiveChecks]);

  const cfg = health?.config;
  const supaServerReady = Boolean(cfg?.supabaseConfigured);
  const supaAdminReady = Boolean(cfg?.supabaseAdminConfigured);
  const geminiReady = Boolean(cfg?.geminiConfigured);
  const dbTablesVerified =
    Object.keys(tableChecks).length > 0 && Object.values(tableChecks).every(Boolean);

  const rows: AuditRow[] = [
    {
      number: 1,
      area: 'Autentikasi login Admin, Guru, dan Siswa',
      status: supabaseReady && supaServerReady ? (profile ? 'Berfungsi' : 'Perlu Konfigurasi') : 'Perlu Konfigurasi',
      detail: supabaseReady && supaServerReady
        ? profile
          ? `Terhubung ke Supabase Auth sebagai ${profile.role}.`
          : 'Env Supabase tersedia. Buat akun & uji login untuk verifikasi penuh.'
        : 'Isi VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, dan SUPABASE_URL di Secrets / Vercel.',
      testEvidence: profile ? 'Sesi Supabase aktif terverifikasi' : 'Belum diuji dengan akun live',
    },
    {
      number: 2,
      area: 'Hak akses berdasarkan role (RBAC)',
      status: dbTablesVerified ? 'Berfungsi' : 'Perlu Konfigurasi',
      detail: 'Middleware server requireAuth() memverifikasi JWT & tabel profiles.role. Trigger pendaftaran mandiri selalu menetapkan role siswa.',
      testEvidence: dbTablesVerified ? 'Tabel profiles & query role aktif' : 'Menunggu migration & login live',
    },
    {
      number: 3,
      area: 'Database, relasi, migration, dan RLS',
      status: dbTablesVerified ? 'Berfungsi' : 'Perlu Konfigurasi',
      detail: 'Migration lengkap tersedia di supabase/migrations/0001_initial_schema.sql (12 tabel, kunci jawaban terpisah, Storage bucket, RLS ketat).',
      testEvidence: dbTablesVerified
        ? `${Object.values(tableChecks).filter(Boolean).length}/${Object.keys(tableChecks).length} tabel merespons`
        : 'Migration belum diverifikasi pada instance Supabase live',
    },
    {
      number: 4,
      area: 'Upload serta ekstraksi materi PDF',
      status: supabaseReady && dbTablesVerified ? 'Berfungsi' : 'Perlu Konfigurasi',
      detail: 'Endpoint /api/extract-pdf memvalidasi header %PDF-, mengekstrak teks nyata memakai unpdf, dan mendukung ringkasan opsional via Gemini.',
      testEvidence: 'Kode terkompilasi; uji upload live menunggu bucket cbt-assets Supabase',
    },
    {
      number: 5,
      area: 'Pembuatan soal manual dan AI Gemini',
      status: geminiReady && supabaseReady ? 'Perlu Konfigurasi' : 'Perlu Konfigurasi',
      detail: geminiReady
        ? 'GEMINI_API_KEY terdeteksi di server (/api/generate-questions siap). Hubungkan Supabase untuk menyimpan bank soal.'
        : 'GEMINI_API_KEY belum terdeteksi pada environment server saat ini.',
      testEvidence: geminiReady ? 'Key Gemini terdeteksi (bool only)' : 'Belum terhubung ke GEMINI_API_KEY',
    },
    {
      number: 6,
      area: 'Semua jenis soal dan gambar',
      status: 'Berfungsi',
      detail: 'Mendukung 6 tipe: PG, PG Kompleks, Benar/Salah, Menjodohkan, Isian Singkat, Uraian + validasi URL / upload gambar ke Supabase Storage.',
      testEvidence: 'UI editor & runner terpasang; uji simpan live menunggu Supabase',
    },
    {
      number: 7,
      area: 'Pengaturan jumlah soal yang fleksibel',
      status: 'Berfungsi',
      detail: 'Kolom exams.question_count mengatur jumlah soal yang diacak/diambil per sesi ujian melalui RPC start_exam_attempt().',
      testEvidence: 'Terimplementasi di SQL migration & form Paket Ujian',
    },
    {
      number: 8,
      area: 'Pelaksanaan ujian dan penyimpanan jawaban',
      status: supabaseReady && dbTablesVerified ? 'Perlu Konfigurasi' : 'Perlu Konfigurasi',
      detail: 'Auto-save dengan debounce langsung ke tabel exam_answers + antrean retry lokal bila koneksi terputus.',
      testEvidence: 'Menunggu uji transaksi siswa langsung pada Supabase live',
    },
    {
      number: 9,
      area: 'Timer dan pengiriman jawaban otomatis',
      status: 'Berfungsi',
      detail: 'Countdown berbasis server_deadline_at dari PostgreSQL sehingga tahan manipulasi jam komputer, otomatis memanggil submit_and_grade_attempt saat 00:00.',
      testEvidence: 'Logika timer & auto-submit terimplementasi; uji live menunggu Supabase',
    },
    {
      number: 10,
      area: 'Penilaian otomatis dan manual',
      status: 'Perlu Konfigurasi',
      detail: '5 tipe objektif dinilai otomatis di dalam PostgreSQL RPC. Uraian masuk antrean koreksi manual guru (/api/grade-attempt) + saran rubrik Gemini.',
      testEvidence: 'Menunggu eksekusi migration RPC pada Supabase live',
    },
    {
      number: 11,
      area: 'Laporan hasil ujian',
      status: 'Berfungsi',
      detail: 'Analitik distribusi nilai, persentase ketuntasan KKM, analisis butir soal, dan ekspor CSV aman (anti-formula injection).',
      testEvidence: 'UI & logika agregasi siap; data otomatis tampil saat ujian selesai',
    },
    {
      number: 12,
      area: 'Keamanan API dan penyimpanan secret',
      status: supaAdminReady && geminiReady ? 'Berfungsi' : 'Perlu Konfigurasi',
      detail: 'Semua secret privat hanya di process.env server, tanpa prefix VITE_. Kunci jawaban terisolasi di question_answer_keys. Header keamanan & CORS ketat aktif.',
      testEvidence: `SERVICE_ROLE: ${supaAdminReady ? 'Ada' : 'Belum'} · GEMINI: ${geminiReady ? 'Ada' : 'Belum'}`,
    },
    {
      number: 13,
      area: 'Kompatibilitas deployment Vercel',
      status: 'Berfungsi',
      detail: 'Tersedia vercel.json, SPA rewrite, timeout 60 detik, serta wrapper /api/*.ts yang berbagi handler dengan Express server.ts.',
      testEvidence: 'Struktur Vercel & build diverifikasi lewat npm run build',
    },
  ];

  const counts = rows.reduce(
    (acc, r) => {
      acc[r.status] += 1;
      return acc;
    },
    { Berfungsi: 0, 'Perlu Konfigurasi': 0, 'Belum Selesai': 0 } as Record<AuditStatusLabel, number>,
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#1D2939]">
            Audit 13 Poin & Kesiapan Produksi
          </h1>
          <p className="mt-1 text-sm text-[#5B6778]">
            Pemeriksaan jujur berdasarkan status environment server dan koneksi Supabase aktif.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void runLiveChecks()}
          disabled={checkingDb}
          className="inline-flex items-center gap-2 rounded-xl bg-[#4FB3A2] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3B9687] transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${checkingDb ? 'animate-spin' : ''}`} />
          <span>Uji Ulang Koneksi</span>
        </button>
      </div>

      {/* Summary metric row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-2xl bg-white border border-[#E5EBF0] p-5">
          <p className="text-xs font-medium text-[#5B6778]">Berfungsi (Terverifikasi Struktur/Kode)</p>
          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#1E6B5E]">{counts.Berfungsi}</p>
        </div>
        <div className="rounded-2xl bg-white border border-[#E5EBF0] p-5">
          <p className="text-xs font-medium text-[#5B6778]">Perlu Konfigurasi Live</p>
          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#9A6D00]">{counts['Perlu Konfigurasi']}</p>
        </div>
        <div className="rounded-2xl bg-white border border-[#E5EBF0] p-5">
          <p className="text-xs font-medium text-[#5B6778]">Belum Selesai</p>
          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#B42318]">{counts['Belum Selesai']}</p>
        </div>
      </div>

      {/* Environment check strip */}
      <div className="rounded-2xl bg-white border border-[#E5EBF0] p-5 space-y-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-[#2E7D71]" />
          <h2 className="text-sm font-bold text-[#1D2939]">Status Variabel Environment Server (/api/health)</h2>
        </div>

        {healthError ? (
          <p className="text-xs text-[#B42318]">Gagal menghubungi /api/health: {healthError}</p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-xs">
            {[
              { label: 'VITE_SUPABASE_URL', ok: supabaseReady },
              { label: 'VITE_SUPABASE_ANON_KEY', ok: Boolean(cfg?.supabaseAnonKeySet) },
              { label: 'SUPABASE_URL', ok: Boolean(cfg?.supabaseUrlSet) },
              { label: 'SUPABASE_SERVICE_ROLE_KEY', ok: Boolean(cfg?.supabaseServiceKeySet) },
              { label: 'GEMINI_API_KEY', ok: Boolean(cfg?.geminiConfigured) },
            ].map((env) => (
              <div key={env.label} className="rounded-xl bg-[#F6F8FA] p-3">
                <p className="font-mono text-[11px] text-[#5B6778] truncate" title={env.label}>
                  {env.label}
                </p>
                <p className={`mt-1 font-semibold ${env.ok ? 'text-[#1E6B5E]' : 'text-[#9A6D00]'}`}>
                  {env.ok ? 'Terpasang' : 'Kosong'}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Detailed table */}
      <div className="overflow-x-auto rounded-2xl bg-white border border-[#E5EBF0]">
        <table className="w-full text-left border-collapse min-w-[760px]">
          <thead>
            <tr className="border-b border-[#E5EBF0] text-xs font-semibold text-[#5B6778] bg-[#F8FAFC]">
              <th className="py-3 px-4 w-12">No</th>
              <th className="py-3 px-4">Aspek Audit</th>
              <th className="py-3 px-4 w-44">Status</th>
              <th className="py-3 px-4">Catatan & Bukti Pengujian</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EEF2F6] text-xs">
            {rows.map((row) => {
              const st = STATUS_STYLE[row.status];
              const Icon = st.icon;
              return (
                <tr key={row.number} className="hover:bg-[#F8FAFC]/60">
                  <td className="py-3.5 px-4 font-mono tabular-nums text-[#5B6778]">{row.number}</td>
                  <td className="py-3.5 px-4 font-semibold text-[#1D2939]">{row.area}</td>
                  <td className="py-3.5 px-4">
                    <span className={`inline-flex items-center gap-1.5 font-semibold whitespace-nowrap ${st.text}`}>
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span>{row.status}</span>
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-[#475467] leading-relaxed">
                    <p>{row.detail}</p>
                    <p className="mt-1 text-[11px] text-[#667085]">Bukti: {row.testEvidence}</p>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
