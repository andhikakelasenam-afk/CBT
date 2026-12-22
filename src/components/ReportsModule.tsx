import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Download } from 'lucide-react';
import type { ExamAttemptItem, ExamItem } from '../types/cbt';
import { supabase } from '../lib/supabase';
import { downloadXlsx, formatDateTimeId } from '../lib/utils';

type ReportAnswerRow = {
  attempt_id: string;
  score_awarded: number | null;
  max_points: number;
  question?: { question_type: string } | null;
};

type AttemptScoreBreakdown = {
  objective: number;
  objectiveMax: number;
  shortAnswer: number;
  shortAnswerMax: number;
  essay: number;
  essayMax: number;
};

export function ReportsModule() {
  const [exams, setExams] = useState<ExamItem[]>([]);
  const [selectedExamId, setSelectedExamId] = useState<string>('all');
  const [attempts, setAttempts] = useState<ExamAttemptItem[]>([]);
  const [classNames, setClassNames] = useState<Record<string, string>>({});
  const [scoreBreakdowns, setScoreBreakdowns] = useState<Record<string, AttemptScoreBreakdown>>({});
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
            '*, grade:exam_attempt_grades(auto_score, manual_score, max_possible_score, final_score, is_passed, published_at), student:profiles(full_name, nisn_nip, email, class_id), exam:exams(title, kkm)',
          )
          .in('status', ['dikumpulkan', 'dinilai'])
          .order('submitted_at', { ascending: false }),
      ]);
      if (eRes.error) throw eRes.error;
      if (aRes.error) throw aRes.error;

      const loadedAttempts = (aRes.data || []) as ExamAttemptItem[];
      const attemptIds = loadedAttempts.map((attempt) => attempt.id);
      const classIds = Array.from(new Set(
        loadedAttempts.map((attempt) => attempt.student?.class_id).filter((id): id is string => Boolean(id)),
      ));

      const nextClassNames: Record<string, string> = {};
      if (classIds.length > 0) {
        const { data: classRows, error: classError } = await supabase
          .from('classes')
          .select('id, name')
          .in('id', classIds);
        if (classError) throw classError;
        for (const row of classRows || []) nextClassNames[row.id] = row.name;
      }

      const nextBreakdowns: Record<string, AttemptScoreBreakdown> = {};
      for (const attempt of loadedAttempts) {
        nextBreakdowns[attempt.id] = {
          objective: 0, objectiveMax: 0,
          shortAnswer: 0, shortAnswerMax: 0,
          essay: 0, essayMax: 0,
        };
      }

      if (attemptIds.length > 0) {
        const answerRows: ReportAnswerRow[] = [];
        const pageSize = 1000;
        for (let offset = 0; ; offset += pageSize) {
          const { data, error } = await supabase
            .from('exam_answers')
            .select('attempt_id, score_awarded, max_points, question:questions(question_type)')
            .in('attempt_id', attemptIds)
            .order('attempt_id')
            .order('id')
            .range(offset, offset + pageSize - 1);
          if (error) throw error;
          const page = (data || []) as ReportAnswerRow[];
          answerRows.push(...page);
          if (page.length < pageSize) break;
        }

        for (const answer of answerRows) {
          const bucket = nextBreakdowns[answer.attempt_id];
          if (!bucket) continue;
          const score = Number(answer.score_awarded ?? 0);
          const maxPoints = Number(answer.max_points ?? 0);
          const questionType = answer.question?.question_type;
          if (questionType === 'isian_singkat') {
            bucket.shortAnswer += score;
            bucket.shortAnswerMax += maxPoints;
          } else if (questionType === 'uraian') {
            bucket.essay += score;
            bucket.essayMax += maxPoints;
          } else {
            bucket.objective += score;
            bucket.objectiveMax += maxPoints;
          }
        }
      }

      setExams((eRes.data || []) as ExamItem[]);
      setAttempts(loadedAttempts);
      setClassNames(nextClassNames);
      setScoreBreakdowns(nextBreakdowns);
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
    const graded = filtered.filter((a) => a.status === 'dinilai' && a.grade?.final_score !== null && a.grade?.final_score !== undefined);
    const avg =
      graded.length > 0
        ? graded.reduce((acc, a) => acc + Number(a.grade?.final_score || 0), 0) / graded.length
        : 0;
    const passed = graded.filter((a) => a.grade?.is_passed === true).length;
    const highest = graded.length > 0 ? Math.max(...graded.map((a) => Number(a.grade?.final_score || 0))) : 0;

    const buckets = [
      { range: '0–49', count: 0 },
      { range: '50–69', count: 0 },
      { range: '70–84', count: 0 },
      { range: '85–100', count: 0 },
    ];
    for (const a of graded) {
      const s = Number(a.grade?.final_score || 0);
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

  const handleExportExcel = () => {
    const headers = [
      'Nama Siswa',
      'NISN',
      'Kelas',
      'Paket Ujian',
      'Status Koreksi',
      'Status Pengiriman Nilai',
      'Skor Objektif',
      'Maks. Objektif',
      'Skor Isian Singkat',
      'Maks. Isian Singkat',
      'Skor Uraian',
      'Maks. Uraian',
      'Total Poin',
      'Maks. Total Poin',
      'Nilai Akhir (0-100)',
      'KKM',
      'Ketuntasan',
      'Waktu Mulai',
      'Waktu Kumpul',
      'Auto Submit',
    ];

    const rows = filtered.map((attempt) => {
      const breakdown = scoreBreakdowns[attempt.id] || {
        objective: 0, objectiveMax: 0,
        shortAnswer: 0, shortAnswerMax: 0,
        essay: 0, essayMax: 0,
      };
      const grade = attempt.grade;
      const fullyGraded = attempt.status === 'dinilai' && grade?.final_score !== null && grade?.final_score !== undefined;
      const totalPoints = Number(grade?.auto_score || 0) + Number(grade?.manual_score || 0);

      return [
        attempt.student?.full_name || '',
        attempt.student?.nisn_nip || '',
        (attempt.student?.class_id && classNames[attempt.student.class_id]) || '',
        attempt.exam?.title || '',
        fullyGraded ? 'Dinilai' : 'Menunggu Koreksi',
        !fullyGraded ? 'Belum Final' : grade?.published_at ? 'Sudah Dikirim' : 'Belum Dikirim',
        breakdown.objective,
        breakdown.objectiveMax,
        breakdown.shortAnswer,
        breakdown.shortAnswerMax,
        breakdown.essay,
        breakdown.essayMax,
        totalPoints,
        grade?.max_possible_score ?? 0,
        fullyGraded ? grade?.final_score : '',
        attempt.exam?.kkm ?? '',
        !fullyGraded ? 'Menunggu Koreksi' : grade?.is_passed ? 'Tuntas' : 'Remedial',
        formatDateTimeId(attempt.started_at),
        formatDateTimeId(attempt.submitted_at),
        attempt.auto_submitted ? 'Ya' : 'Tidak',
      ];
    });

    downloadXlsx(
      `rekap-nilai-cbt-${selectedExamId === 'all' ? 'semua-ujian' : 'ujian-terpilih'}.xlsx`,
      headers,
      rows,
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#1D2939]">Laporan Hasil Ujian</h1>
          <p className="mt-1 text-sm text-[#5B6778]">
            Rekap nilai dari Supabase, termasuk rincian objektif, isian singkat, uraian, dan unduhan Excel.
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
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#4FB3A2] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3B9687] disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Unduh Excel</span>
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
                    {a.status !== 'dinilai'
                      ? 'Menunggu Koreksi'
                      : a.grade?.published_at
                        ? 'Nilai sudah dikirim'
                        : 'Dinilai · Belum dikirim'}
                  </td>
                  <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-[#1D2939]">
                    {a.grade?.final_score ?? '—'}
                  </td>
                  <td className="py-3 px-4 font-semibold">
                    {a.grade?.is_passed === true ? (
                      <span className="text-[#1E6B5E]">Tuntas</span>
                    ) : a.grade?.is_passed === false ? (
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
