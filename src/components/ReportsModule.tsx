import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Download } from 'lucide-react';
import type { ExamAttemptItem, ExamItem } from '../types/cbt';
import { supabase } from '../lib/supabase';
import { downloadCsv, formatDateTimeId } from '../lib/utils';

export function ReportsModule() {
  const [exams, setExams] = useState<ExamItem[]>([]);
  const [selectedExamId, setSelectedExamId] = useState<string>('all');
  const [attempts, setAttempts] = useState<ExamAttemptItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadReports = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [eRes, aRes] = await Promise.all([
        supabase.from('exams').select('id, title, kkm').order('created_at', { ascending: false }),
        supabase
          .from('exam_attempts')
          .select(
            '*, student:profiles(full_name, nisn_nip, email), exam:exams(title, kkm)',
          )
          .in('status', ['dikumpulkan', 'dinilai'])
          .order('submitted_at', { ascending: false }),
      ]);
      if (eRes.error) throw eRes.error;
      if (aRes.error) throw aRes.error;
      setExams((eRes.data || []) as ExamItem[]);
      setAttempts((aRes.data || []) as ExamAttemptItem[]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat laporan hasil ujian.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const filtered = useMemo(
    () =>
      selectedExamId === 'all'
        ? attempts
        : attempts.filter((a) => a.exam_id === selectedExamId),
    [attempts, selectedExamId],
  );

  const summary = useMemo(() => {
    const graded = filtered.filter((a) => a.final_score !== null);
    const avg =
      graded.length > 0
        ? graded.reduce((acc, a) => acc + Number(a.final_score || 0), 0) / graded.length
        : 0;
    const passed = graded.filter((a) => a.is_passed === true).length;
    const highest = graded.length > 0 ? Math.max(...graded.map((a) => Number(a.final_score || 0))) : 0;

    const buckets = [
      { range: '0–49', count: 0 },
      { range: '50–69', count: 0 },
      { range: '70–84', count: 0 },
      { range: '85–100', count: 0 },
    ];
    for (const a of graded) {
      const s = Number(a.final_score || 0);
      if (s < 50) buckets[0].count += 1;
      else if (s < 70) buckets[1].count += 1;
      else if (s < 85) buckets[2].count += 1;
      else buckets[3].count += 1;
    }

    return {
      total: filtered.length,
      avg: Math.round(avg * 10) / 10,
      passRate: graded.length > 0 ? Math.round((passed / graded.length) * 100) : 0,
      highest,
      buckets,
    };
  }, [filtered]);

  const handleExportCsv = () => {
    downloadCsv(
      `laporan-cbt-${selectedExamId === 'all' ? 'semua' : selectedExamId}.csv`,
      ['Nama Siswa', 'NISN', 'Ujian', 'Status', 'Nilai Akhir', 'Ketuntasan', 'Waktu Kumpul', 'Auto Submit'],
      filtered.map((a) => [
        a.student?.full_name || '',
        a.student?.nisn_nip || '',
        a.exam?.title || '',
        a.status,
        a.final_score ?? '',
        a.is_passed === true ? 'Tuntas' : a.is_passed === false ? 'Remedial' : 'Menunggu Koreksi',
        formatDateTimeId(a.submitted_at),
        a.auto_submitted ? 'Ya' : 'Tidak',
      ]),
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#1D2939]">Laporan Hasil Ujian</h1>
          <p className="mt-1 text-sm text-[#5B6778]">
            Rekap skor langsung dari Supabase dengan ekspor CSV yang aman dari injeksi formula.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={selectedExamId}
            onChange={(e) => setSelectedExamId(e.target.value)}
            className="rounded-xl border border-[#E5EBF0] bg-white px-3.5 py-2 text-xs font-medium"
          >
            <option value="all">Semua Paket Ujian</option>
            {exams.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.title}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={filtered.length === 0}
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#4FB3A2] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3B9687] disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Ekspor CSV</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-2xl bg-[#FFF0ED] border border-[#FA6D56]/40 p-4 text-xs text-[#B42318]">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-white border border-[#E5EBF0] p-5">
          <p className="text-xs text-[#5B6778]">Peserta Selesai</p>
          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#1D2939]">{summary.total}</p>
        </div>
        <div className="rounded-2xl bg-white border border-[#E5EBF0] p-5">
          <p className="text-xs text-[#5B6778]">Rata-rata Nilai</p>
          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#2E7D71]">{summary.avg}</p>
        </div>
        <div className="rounded-2xl bg-white border border-[#E5EBF0] p-5">
          <p className="text-xs text-[#5B6778]">Ketuntasan KKM</p>
          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#9A6D00]">{summary.passRate}%</p>
        </div>
        <div className="rounded-2xl bg-white border border-[#E5EBF0] p-5">
          <p className="text-xs text-[#5B6778]">Skor Tertinggi</p>
          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#DC4D36]">{summary.highest}</p>
        </div>
      </div>

      <div className="rounded-3xl bg-white border border-[#E5EBF0] p-6">
        <h2 className="text-sm font-bold text-[#1D2939] mb-4">Distribusi Rentang Nilai</h2>
        <div className="h-56 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={summary.buckets}>
              <XAxis dataKey="range" tick={{ fontSize: 12, fill: '#5B6778' }} axisLine={false} tickLine={false} />
              <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#5B6778' }} axisLine={false} tickLine={false} />
              <Tooltip />
              <Bar dataKey="count" name="Jumlah Siswa" fill="#4FB3A2" radius={[8, 8, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="overflow-x-auto rounded-3xl bg-white border border-[#E5EBF0]">
        <table className="w-full text-left border-collapse min-w-[680px]">
          <thead>
            <tr className="border-b border-[#E5EBF0] bg-[#F8FAFC] text-xs font-semibold text-[#5B6778]">
              <th className="py-3 px-4">Siswa</th>
              <th className="py-3 px-4">Paket Ujian</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4 text-right">Nilai</th>
              <th className="py-3 px-4">Keterangan</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EEF2F6] text-xs">
            {loading ? (
              <tr>
                <td colSpan={5} className="p-6 text-center text-[#5B6778]">
                  Memuat laporan...
                </td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={5} className="p-8 text-center text-[#5B6778]">
                  Belum ada hasil ujian tersimpan di Supabase.
                </td>
              </tr>
            ) : (
              filtered.map((a) => (
                <tr key={a.id} className="hover:bg-[#F8FAFC]/60">
                  <td className="py-3 px-4">
                    <p className="font-semibold text-[#1D2939]">{a.student?.full_name || 'Siswa'}</p>
                    <p className="text-[11px] text-[#5B6778] font-mono">{a.student?.nisn_nip || a.student?.email || '—'}</p>
                  </td>
                  <td className="py-3 px-4 text-[#475467]">{a.exam?.title || '—'}</td>
                  <td className="py-3 px-4 text-[#475467]">
                    {a.status === 'dinilai' ? 'Dinilai' : 'Menunggu Koreksi'}
                  </td>
                  <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-[#1D2939]">
                    {a.final_score ?? '—'}
                  </td>
                  <td className="py-3 px-4 font-semibold">
                    {a.is_passed === true ? (
                      <span className="text-[#1E6B5E]">Tuntas</span>
                    ) : a.is_passed === false ? (
                      <span className="text-[#B42318]">Remedial</span>
                    ) : (
                      <span className="text-[#9A6D00]">Belum Final</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
