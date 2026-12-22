import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, BarChart3, BookOpen, ClipboardCheck, FileCheck2, FileText, GraduationCap, Users } from 'lucide-react';
import type { NavSectionId, Profile, SubjectItem } from '../types/cbt';
import { supabase } from '../lib/supabase';

const HERO_IMG = '/src/assets/images/hero_cbt_students_1797811400713.jpg';
const AVATAR_GURU_1 = '/src/assets/images/avatar_guru_1_1797811400474.jpg';
const AVATAR_GURU_2 = '/src/assets/images/avatar_guru_2_1797811402058.jpg';

interface DashboardOverviewProps {
  profile: Profile | null;
  supabaseReady: boolean;
  searchQuery: string;
  onNavigate: (id: NavSectionId) => void;
  onOpenLogin: () => void;
}

interface LiveStats {
  studentsCount: number;
  teachersCount: number;
  questionsCount: number;
  completedAttempts: number;
  activeExamsCount: number;
  subjects: Array<SubjectItem & { questionCount: number }>;
  teachers: Array<{ id: string; full_name: string; email: string | null; nisn_nip: string | null }>;
  progressSeries: Array<{ label: string; rataNilai: number; peserta: number }>;
}

const DEFAULT_SUBJECT_PALETTE = [
  { code: 'MTK', name: 'Matematika', short_label: 'M', accent_color: '#F6C422' },
  { code: 'IPA', name: 'IPAS (Sains & Sosial)', short_label: 'I', accent_color: '#4FB3A2' },
  { code: 'BIN', name: 'Bahasa Indonesia', short_label: 'B', accent_color: '#FA6D56' },
  { code: 'PPK', name: 'Pendidikan Pancasila', short_label: 'P', accent_color: '#F4A2B2' },
];

export function DashboardOverview({
  profile,
  supabaseReady,
  searchQuery,
  onNavigate,
  onOpenLogin,
}: DashboardOverviewProps) {
  const [stats, setStats] = useState<LiveStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const client = supabase;
    if (!client || !profile) {
      setStats(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);

    const load = async () => {
      try {
        const [subjectsRes, examsRes, attemptsRes] = await Promise.all([
          client.from('subjects').select('id, code, name, short_label, accent_color, description').order('name'),
          client.from('exams').select('id, status, subject_id'),
          client.from('exam_attempts').select('id, status, submitted_at, created_at, grade:exam_attempt_grades(final_score)').limit(200),
        ]);

        if (subjectsRes.error) throw subjectsRes.error;
        const subjectsData = (subjectsRes.data || []) as SubjectItem[];
        const attemptsData = (attemptsRes.data || []) as Array<{
          id: string;
          status: string;
          grade?: { final_score: number | null } | null;
          submitted_at: string | null;
          created_at: string;
        }>;
        const examsData = (examsRes.data || []) as Array<{ id: string; status: string; subject_id: string }>;

        let studentsCount = 0;
        let teachersCount = 0;
        let questionsCount = 0;
        let teachers: LiveStats['teachers'] = [];
        const questionCountBySubject = new Map<string, number>();

        if (profile.role === 'admin' || profile.role === 'guru') {
          const [profRes, qRes] = await Promise.all([
            client.from('profiles').select('id, full_name, email, role, nisn_nip').eq('is_active', true),
            client.from('questions').select('id, subject_id'),
          ]);

          if (!profRes.error && profRes.data) {
            const rows = profRes.data as Array<{
              id: string;
              full_name: string;
              email: string | null;
              role: string;
              nisn_nip: string | null;
            }>;
            studentsCount = rows.filter((r) => r.role === 'siswa').length;
            const teacherRows = rows.filter((r) => r.role === 'guru' || r.role === 'admin');
            teachersCount = teacherRows.length;
            teachers = teacherRows.slice(0, 4);
          }

          if (!qRes.error && qRes.data) {
            questionsCount = qRes.data.length;
            for (const q of qRes.data as Array<{ subject_id: string }>) {
              questionCountBySubject.set(q.subject_id, (questionCountBySubject.get(q.subject_id) || 0) + 1);
            }
          }
        }

        const graded = attemptsData.filter((a) => a.grade?.final_score !== null && a.grade?.final_score !== undefined);
        const monthlyMap = new Map<string, { sum: number; count: number }>();
        for (const a of graded) {
          const dt = new Date(a.submitted_at || a.created_at);
          const key = new Intl.DateTimeFormat('id-ID', { month: 'short' }).format(dt);
          const cur = monthlyMap.get(key) || { sum: 0, count: 0 };
          monthlyMap.set(key, { sum: cur.sum + Number(a.grade?.final_score || 0), count: cur.count + 1 });
        }

        const progressSeries = Array.from(monthlyMap.entries()).map(([label, v]) => ({
          label,
          rataNilai: Math.round((v.sum / v.count) * 10) / 10,
          peserta: v.count,
        }));

        if (!cancelled) {
          setStats({
            studentsCount,
            teachersCount,
            questionsCount,
            completedAttempts: attemptsData.filter((a) => a.status !== 'berlangsung').length,
            activeExamsCount: examsData.filter((e) => e.status === 'aktif').length,
            subjects: subjectsData.map((s) => ({
              ...s,
              questionCount: questionCountBySubject.get(s.id) || 0,
            })),
            teachers,
            progressSeries,
          });
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat ringkasan dari Supabase.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [profile]);

  const filteredSubjects = useMemo(() => {
    const base =
      stats && stats.subjects.length > 0
        ? stats.subjects
        : DEFAULT_SUBJECT_PALETTE.map((s, idx) => ({
            id: `template-${idx}`,
            code: s.code,
            name: s.name,
            short_label: s.short_label,
            accent_color: s.accent_color,
            description: null,
            questionCount: 0,
          }));
    const q = searchQuery.trim().toLowerCase();
    if (!q) return base.slice(0, 4);
    return base.filter((s) => s.name.toLowerCase().includes(q) || s.code.toLowerCase().includes(q)).slice(0, 6);
  }, [stats, searchQuery]);

  const isLive = Boolean(supabaseReady && profile && stats);

  return (
    <div className="space-y-6">
      <div className="hidden flex-wrap items-end justify-between gap-3 sm:flex">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#1D2939]">
            Ringkasan Analitik CBT
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-[#5B6778]">
            {isLive
              ? 'Data ditampilkan langsung dari database Supabase sekolah.'
              : !supabaseReady
                ? 'Menunggu konfigurasi Supabase — tidak ada data simulasi yang ditampilkan sebagai data asli.'
                : 'Masuk dengan akun Admin, Guru, atau Siswa untuk memuat data langsung dari Supabase.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('audit')}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5EBF0] bg-white px-4 py-2 text-xs font-semibold text-[#1D2939] hover:border-[#4FB3A2] transition-colors cursor-pointer whitespace-nowrap"
        >
          <span>Laporan Audit 13 Poin</span>
          <ArrowRight className="h-3.5 w-3.5 text-[#2E7D71]" />
        </button>
      </div>

      {errorMsg && (
        <div className="rounded-2xl bg-[#FFF0ED] border border-[#FA6D56]/40 px-4 py-3 text-xs text-[#B42318]">
          Gagal membaca Supabase: {errorMsg}
        </div>
      )}

      {/* Hero Banner matching reference teal banner */}
      <section className="relative overflow-hidden rounded-[28px] bg-gradient-to-br from-[#1713C7] via-[#241BCE] to-[#4439E8] text-white shadow-[0_18px_40px_rgba(23,19,199,0.18)] lg:rounded-3xl lg:bg-[#4FB3A2] lg:bg-none lg:shadow-none">
        <div className="grid grid-cols-1 md:grid-cols-12 items-stretch">
          <div className="md:col-span-7 p-6 sm:p-8 lg:p-10 flex flex-col justify-between relative z-10">
            <div>
              <h2 className="text-2xl sm:text-3xl lg:text-[34px] font-bold leading-tight text-balance">
                Belajar & Ujian Lebih Terarah di Kelas 6 SD
              </h2>
              <p className="mt-2.5 hidden max-w-lg text-sm leading-relaxed text-white/90 sm:block">
                Kelola materi PDF, buat soal manual maupun dengan AI Gemini, jalankan ujian bertimer otomatis, dan pantau hasil belajar secara transparan.
              </p>
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-6">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#FA6D56] text-white shrink-0">
                  <GraduationCap className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-xs text-white/85">Siswa Terdaftar</p>
                  <p className="text-lg font-bold font-mono tabular-nums">
                    {isLive && stats ? stats.studentsCount : '—'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#F6C422] text-[#1D2939] shrink-0">
                  <Users className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-xs text-white/85">Guru & Admin</p>
                  <p className="text-lg font-bold font-mono tabular-nums">
                    {isLive && stats ? stats.teachersCount : '—'}
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="hidden md:col-span-5 md:relative md:block md:min-h-[240px]">
            <img
              src={HERO_IMG}
              alt="Ilustrasi siswa Kelas 6 SD membawa buku dan tablet"
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover object-right md:object-center"
            />
          </div>
        </div>
      </section>

      {/* Quick action cards: compact two-column layout on phones */}
      {profile && profile.role !== 'siswa' && (
        <section className="space-y-3 lg:hidden">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-[#1D2939]">Menu Utama</h3>
            <span className="text-[11px] font-medium text-[#7A8797]">Akses cepat</span>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {(
              [
                { id: 'materials' as NavSectionId, title: 'Materi Online', caption: 'Materi dari link online', icon: FileText, iconBg: 'bg-[#E9ECFF]', iconColor: 'text-[#362BCB]' },
                { id: 'questions' as NavSectionId, title: 'Bank Soal', caption: 'Kelola kumpulan soal', icon: BookOpen, iconBg: 'bg-[#FFF0D9]', iconColor: 'text-[#BC7718]' },
                { id: 'exams' as NavSectionId, title: 'Paket Ujian', caption: 'Atur jadwal dan token', icon: ClipboardCheck, iconBg: 'bg-[#E2F7F2]', iconColor: 'text-[#238776]' },
                { id: 'grading' as NavSectionId, title: 'Koreksi', caption: 'Periksa jawaban siswa', icon: FileCheck2, iconBg: 'bg-[#FFE9E5]', iconColor: 'text-[#E35D47]' },
                { id: 'reports' as NavSectionId, title: 'Laporan', caption: 'Pantau hasil ujian', icon: BarChart3, iconBg: 'bg-[#E8F0FF]', iconColor: 'text-[#3466B9]' },
                ...(profile.role === 'admin'
                  ? [{ id: 'users' as const, title: 'Pengguna', caption: 'Atur akun dan kelas', icon: Users, iconBg: 'bg-[#F5EAFE]', iconColor: 'text-[#8D54BB]' }]
                  : []),
              ] as Array<{
                id: NavSectionId;
                title: string;
                caption: string;
                icon: React.ComponentType<{ className?: string }>;
                iconBg: string;
                iconColor: string;
              }>
            ).map((action) => {
              const Icon = action.icon;
              return (
                <button
                  key={action.id}
                  type="button"
                  onClick={() => onNavigate(action.id)}
                  className="flex min-h-[124px] flex-col items-start justify-between rounded-[22px] border border-[#EDF0F5] bg-white p-4 text-left shadow-[0_8px_24px_rgba(26,36,88,0.06)] transition-all hover:-translate-y-0.5 hover:shadow-[0_14px_28px_rgba(26,36,88,0.1)]"
                >
                  <span className={`flex h-10 w-10 items-center justify-center rounded-2xl ${action.iconBg} ${action.iconColor}`}>
                    <Icon className="h-5 w-5" />
                  </span>
                  <span className="mt-3">
                    <span className="block text-sm font-bold text-[#1D2939]">{action.title}</span>
                    <span className="mt-0.5 block text-[10px] leading-snug text-[#7A8797]">{action.caption}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Bottom 3-column grid faithfully adapted from reference */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Column 1: Mata Pelajaran */}
        <section className="lg:col-span-4 space-y-3.5">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-[#1D2939]">Mata Pelajaran</h3>
            <span className="text-xs text-[#5B6778]">
              {isLive ? 'Dari Supabase' : 'Daftar Kurikulum'}
            </span>
          </div>

          <div className="space-y-2.5">
            {filteredSubjects.map((subj, idx) => {
              const isHighlighted = idx === 1;
              return (
                <div
                  key={subj.id}
                  className={`flex items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3 transition-shadow ${
                    isHighlighted
                      ? 'shadow-[0_12px_28px_rgba(29,41,57,0.08)]'
                      : 'border border-[#E5EBF0]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-bold text-white"
                      style={{ backgroundColor: subj.accent_color || '#4FB3A2' }}
                    >
                      {subj.short_label || subj.name.slice(0, 1)}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#1D2939] truncate">{subj.name}</p>
                      <p className="text-xs text-[#5B6778] tabular-nums">
                        {isLive && (profile?.role === 'admin' || profile?.role === 'guru')
                          ? `${subj.questionCount} butir soal`
                          : subj.code}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (!profile) {
                        onOpenLogin();
                      } else if (profile.role === 'siswa') {
                        onNavigate('student-exams');
                      } else {
                        onNavigate('questions');
                      }
                    }}
                    className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isHighlighted
                        ? 'bg-[#FA6D56] text-white hover:bg-[#E5553E]'
                        : 'bg-[#F2F5F7] text-[#1D2939] hover:bg-[#E5EBF0]'
                    }`}
                  >
                    {profile?.role === 'siswa' ? 'Ujian' : 'Kelola'}
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        {/* Column 2: Aktivitas & Nilai */}
        <section className="lg:col-span-5 space-y-3.5">
          <h3 className="text-base font-bold text-[#1D2939]">Aktivitas Saat Ini</h3>

          <div className="rounded-3xl bg-[#4FB3A2] p-5 text-white">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-sm font-bold">Perkembangan Nilai Bulanan</p>
                <p className="text-xs text-white/85 mt-0.5">
                  {isLive && stats && stats.progressSeries.length > 0
                    ? 'Rata-rata skor dari ujian yang telah dinilai'
                    : 'Belum ada data nilai tersimpan di Supabase'}
                </p>
              </div>
              <BookOpen className="h-4 w-4 text-white/85 shrink-0" />
            </div>

            <div className="mt-4 h-36 w-full">
              {loading ? (
                <div className="flex h-full items-center justify-center text-xs text-white/85">
                  Memuat grafik...
                </div>
              ) : isLive && stats && stats.progressSeries.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={stats.progressSeries} margin={{ top: 6, right: 6, left: -24, bottom: 0 }}>
                    <defs>
                      <linearGradient id="cbtScoreGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#FFFFFF" stopOpacity={0.45} />
                        <stop offset="95%" stopColor="#FFFFFF" stopOpacity={0.05} />
                      </linearGradient>
                    </defs>
                    <XAxis dataKey="label" tick={{ fill: '#EAF6F4', fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis domain={[0, 100]} tick={{ fill: '#EAF6F4', fontSize: 11 }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#1D2939',
                        border: 'none',
                        borderRadius: '10px',
                        color: '#FFFFFF',
                        fontSize: '12px',
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="rataNilai"
                      name="Rata-rata Nilai"
                      stroke="#FFFFFF"
                      strokeWidth={2.5}
                      fillOpacity={1}
                      fill="url(#cbtScoreGrad)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex h-full flex-col items-center justify-center rounded-2xl border border-white/25 bg-white/10 px-4 text-center">
                  <p className="text-xs font-medium text-white">
                    Grafik otomatis terisi setelah ada hasil ujian nyata di Supabase.
                  </p>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="rounded-3xl bg-[#F6C422] p-5 text-[#1D2939]">
              <p className="text-2xl sm:text-3xl font-bold font-mono tabular-nums">
                {isLive && stats ? stats.completedAttempts : '0'}
              </p>
              <p className="mt-1 text-xs font-semibold text-[#1D2939]/85">Ujian Selesai</p>
            </div>
            <div className="rounded-3xl bg-[#FA6D56] p-5 text-white">
              <p className="text-2xl sm:text-3xl font-bold font-mono tabular-nums">
                {isLive && stats ? (profile?.role === 'siswa' ? stats.activeExamsCount : stats.questionsCount) : '0'}
              </p>
              <p className="mt-1 text-xs font-semibold text-white/90">
                {profile?.role === 'siswa' ? 'Ujian Aktif' : 'Butir Bank Soal'}
              </p>
            </div>
          </div>
        </section>

        {/* Column 3: Tim Pengajar */}
        <section className="lg:col-span-3 space-y-3.5">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-[#1D2939]">Tim Pengajar</h3>
            {(profile?.role === 'admin') && (
              <button
                type="button"
                onClick={() => onNavigate('users')}
                className="text-xs font-semibold text-[#2E7D71] hover:underline cursor-pointer"
              >
                Kelola
              </button>
            )}
          </div>

          <div className="space-y-2.5">
            {isLive && stats && stats.teachers.length > 0 ? (
              stats.teachers.map((t, idx) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between gap-3 rounded-2xl bg-white border border-[#E5EBF0] px-3.5 py-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <img
                      src={idx % 2 === 0 ? AVATAR_GURU_1 : AVATAR_GURU_2}
                      alt={`Foto ${t.full_name}`}
                      referrerPolicy="no-referrer"
                      className="h-9 w-9 rounded-full object-cover shrink-0 bg-[#F2F5F7]"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#1D2939] truncate">{t.full_name}</p>
                      <p className="text-[11px] text-[#5B6778] truncate">
                        {t.nisn_nip ? `NIP ${t.nisn_nip}` : 'Pengajar CBT'}
                      </p>
                    </div>
                  </div>
                </div>
              ))
            ) : (
              <div className="rounded-2xl bg-white border border-[#E5EBF0] p-4 space-y-3">
                <div className="flex items-center gap-3">
                  <img
                    src={AVATAR_GURU_1}
                    alt="Ilustrasi guru SD"
                    referrerPolicy="no-referrer"
                    className="h-10 w-10 rounded-full object-cover shrink-0 bg-[#F2F5F7]"
                  />
                  <img
                    src={AVATAR_GURU_2}
                    alt="Ilustrasi wali kelas SD"
                    referrerPolicy="no-referrer"
                    className="h-10 w-10 rounded-full object-cover shrink-0 bg-[#F2F5F7] -ml-5 ring-2 ring-white"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#1D2939]">Belum Ada Data</p>
                    <p className="text-[11px] text-[#5B6778]">Terisi dari tabel profiles</p>
                  </div>
                </div>
                <p className="text-xs text-[#5B6778] leading-relaxed">
                  {supabaseReady
                    ? 'Masuk sebagai Admin atau Guru untuk melihat daftar pengajar aktif dari Supabase.'
                    : 'Hubungkan Supabase lalu tambahkan akun Admin dan Guru sesuai panduan.'}
                </p>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
