import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Send,
  Trash2,
  Undo2,
} from 'lucide-react';
import type { ExamAnswerItem, ExamAttemptItem, Profile } from '../types/cbt';
import {
  adminDeleteExamAttemptReset,
  adminListPendingExamResets,
  adminResetExamAttempt,
  adminUndoExamAttemptReset,
  saveManualGradeViaServer,
  suggestEssayGradeViaServer,
  type AdminPendingExamReset,
} from '../lib/api';
import { supabase } from '../lib/supabase';
import { formatDateTimeId } from '../lib/utils';

interface GradingModuleProps {
  profile: Profile;
}

export function GradingModule({ profile }: GradingModuleProps) {
  const isAdmin = profile.role === 'admin';
  const [attempts, setAttempts] = useState<ExamAttemptItem[]>([]);
  const [selectedAttempt, setSelectedAttempt] = useState<ExamAttemptItem | null>(null);
  const [manualAnswers, setManualAnswers] = useState<ExamAnswerItem[]>([]);
  const [draftScores, setDraftScores] = useState<Record<string, number>>({});
  const [draftFeedback, setDraftFeedback] = useState<Record<string, string>>({});
  const [aiBusyId, setAiBusyId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [pendingResets, setPendingResets] = useState<AdminPendingExamReset[]>([]);
  const [resetTarget, setResetTarget] = useState<ExamAttemptItem | null>(null);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [undoTarget, setUndoTarget] = useState<AdminPendingExamReset | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AdminPendingExamReset | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [publishSubjectFilter, setPublishSubjectFilter] = useState('all');
  const [publishingId, setPublishingId] = useState<string | null>(null);

  const loadQueue = useCallback(async (): Promise<ExamAttemptItem[]> => {
    if (!supabase) return [];
    setLoading(true);
    setErrorMsg(null);
    try {
      const { data, error } = await supabase
        .from('exam_attempts')
        .select(
          '*, grade:exam_attempt_grades(*), student:profiles(full_name, email, nisn_nip, username, class_id), exam:exams(title, kkm, duration_minutes, subject:subjects(id, name, accent_color))',
        )
        .in('status', ['dikumpulkan', 'dinilai'])
        .order('submitted_at', { ascending: false })
        .limit(1000);
      if (error) throw error;
      const rows = (data || []) as ExamAttemptItem[];
      setAttempts(rows);
      return rows;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat antrean koreksi.');
      return [];
    } finally {
      setLoading(false);
    }
  }, []);

  const loadPendingResets = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const rows = await adminListPendingExamResets();
      setPendingResets(rows);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat riwayat reset.');
    }
  }, [isAdmin]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  useEffect(() => {
    if (isAdmin) void loadPendingResets();
  }, [isAdmin, loadPendingResets]);

  // Refresh the local clock while reset backups are visible so Hapus appears
  // automatically once the one-minute grace period has elapsed.
  useEffect(() => {
    if (!isAdmin || pendingResets.length === 0) return;
    const intervalId = window.setInterval(() => setClockNow(Date.now()), 1000);
    return () => window.clearInterval(intervalId);
  }, [isAdmin, pendingResets.length]);

  const openAttempt = async (att: ExamAttemptItem) => {
    if (!supabase) return;
    setSelectedAttempt(att);
    setErrorMsg(null);
    setSuccessMsg(null);

    const { data, error } = await supabase
      .from('exam_answers')
      .select(
        '*, question:questions(id, question_type, stem, points, answer_key:question_answer_keys(rubric, answer_key_json))',
      )
      .eq('attempt_id', att.id);

    if (error) {
      setErrorMsg(error.message);
      return;
    }

    const manualItems = ((data || []) as ExamAnswerItem[]).filter(
      (a) => a.question?.question_type === 'isian_singkat' || a.question?.question_type === 'uraian',
    );
    setManualAnswers(manualItems);

    const scores: Record<string, number> = {};
    const fbs: Record<string, string> = {};
    for (const answer of manualItems) {
      scores[answer.id] = answer.score_awarded ?? 0;
      fbs[answer.id] = answer.teacher_feedback || '';
    }
    setDraftScores(scores);
    setDraftFeedback(fbs);
  };

  const handleSuggestAi = async (ans: ExamAnswerItem) => {
    if (!ans.question || ans.question.question_type !== 'uraian') return;
    setAiBusyId(ans.id);
    setErrorMsg(null);
    try {
      const suggestion = await suggestEssayGradeViaServer({
        stem: ans.question.stem,
        studentAnswer: ans.answer_json?.text || '(kosong)',
        rubric: ans.question.answer_key?.rubric || '',
        maxPoints: Number(ans.max_points) || 20,
      });
      setDraftScores((prev) => ({ ...prev, [ans.id]: suggestion.suggestedScore }));
      setDraftFeedback((prev) => ({ ...prev, [ans.id]: suggestion.feedback }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal meminta saran rubrik Gemini.');
    } finally {
      setAiBusyId(null);
    }
  };

  const handleSaveGrade = async (ans: ExamAnswerItem) => {
    if (!selectedAttempt) return;
    setSavingId(ans.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const savedGrade = await saveManualGradeViaServer({
        attemptId: selectedAttempt.id,
        answerId: ans.id,
        scoreAwarded: Number(draftScores[ans.id] ?? 0),
        teacherFeedback: draftFeedback[ans.id] || '',
      });

      // Update the saved answer locally instead of querying every answer again.
      const savedFeedback = draftFeedback[ans.id]?.trim() || null;
      setManualAnswers((current) =>
        current.map((answer) =>
          answer.id === ans.id
            ? {
                ...answer,
                score_awarded: savedGrade.scoreAwarded,
                teacher_feedback: savedFeedback,
                is_correct: savedGrade.scoreAwarded >= Number(answer.max_points || 10) * 0.6,
                graded_at: new Date().toISOString(),
              }
            : answer,
        ),
      );

      setSuccessMsg('Skor isian singkat/uraian disimpan dan nilai akhir ujian telah dihitung ulang.');

      // Refresh only this attempt so its status and final grade stay current.
      if (supabase) {
        try {
          const { data, error } = await supabase
            .from('exam_attempts')
            .select(
              '*, grade:exam_attempt_grades(*), student:profiles(full_name, email, nisn_nip, username, class_id), exam:exams(title, kkm, duration_minutes, subject:subjects(id, name, accent_color))',
            )
            .eq('id', selectedAttempt.id)
            .maybeSingle();

          if (error) throw error;
          if (!data) throw new Error('Ringkasan percobaan ujian tidak ditemukan.');

          const refreshedAttempt = data as ExamAttemptItem;
          setAttempts((current) =>
            current.map((attempt) => (attempt.id === refreshedAttempt.id ? refreshedAttempt : attempt)),
          );
          setSelectedAttempt((current) =>
            current?.id === refreshedAttempt.id ? refreshedAttempt : current,
          );
        } catch (refreshError) {
          const detail =
            refreshError instanceof Error ? ` (${refreshError.message})` : '';
          setErrorMsg(
            `Skor berhasil disimpan, tetapi ringkasan nilai belum diperbarui otomatis. Muat ulang halaman untuk menyegarkannya.${detail}`,
          );
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan koreksi manual.');
    } finally {
      setSavingId(null);
    }
  };

  const handlePublishResult = async (attempt: ExamAttemptItem) => {
    if (!supabase || attempt.grade?.final_score === null || attempt.grade?.final_score === undefined) return;
    const studentName = attempt.student?.full_name || 'Siswa';
    const subjectName = attempt.exam?.subject?.name || 'Umum';
    const score = attempt.grade.final_score;
    if (!window.confirm(`Kirim nilai ${score} untuk ${studentName} pada ${subjectName}?`)) return;

    setPublishingId(attempt.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const { error } = await supabase.rpc('publish_exam_attempt_result', { p_attempt_id: attempt.id });
      if (error) throw error;
      setSuccessMsg(`Nilai ${studentName} untuk ${subjectName} berhasil dikirim ke akun siswa.`);
      await loadQueue();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengirim nilai kepada siswa.');
    } finally {
      setPublishingId(null);
    }
  };

  const completedAttempts = attempts.filter(
    (attempt) =>
      attempt.status === 'dinilai' &&
      attempt.grade?.final_score !== null &&
      attempt.grade?.final_score !== undefined,
  );
  const publishSubjects = Array.from(
    new Map<string, string>(
      completedAttempts.map((attempt) => [
        attempt.exam?.subject?.id || 'none',
        attempt.exam?.subject?.name || 'Umum',
      ] as const),
    ).entries(),
  )
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'id'));
  const filteredPublishAttempts =
    publishSubjectFilter === 'all'
      ? completedAttempts
      : completedAttempts.filter((attempt) => (attempt.exam?.subject?.id || 'none') === publishSubjectFilter);

  const handleResetExam = async () => {
    if (!resetTarget || resetConfirmText.trim().toUpperCase() !== 'RESET') return;
    setResetBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const response = await adminResetExamAttempt(resetTarget.id);
      const studentName = resetTarget.student?.full_name || 'Siswa';
      const examTitle = resetTarget.exam?.title || 'Ujian';
      setSuccessMsg(`${studentName} — ${examTitle}: ${response.result.message}`);
      if (selectedAttempt?.id === resetTarget.id) {
        setSelectedAttempt(null);
        setManualAnswers([]);
      }
      setResetTarget(null);
      setResetConfirmText('');
      await Promise.all([loadQueue(), loadPendingResets()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mereset ujian siswa.');
    } finally {
      setResetBusy(false);
    }
  };

  const handleUndoExamReset = async () => {
    if (!undoTarget || !undoTarget.undo_available) return;
    setUndoBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const response = await adminUndoExamAttemptReset(undoTarget.reset_id);
      setSuccessMsg(response.result.message);
      setUndoTarget(null);
      await Promise.all([loadQueue(), loadPendingResets()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membatalkan reset ujian.');
      await loadPendingResets();
    } finally {
      setUndoBusy(false);
    }
  };

  const handleDeleteExamReset = async () => {
    if (!deleteTarget || deleteConfirmText.trim().toUpperCase() !== 'HAPUS') return;
    const resetTime = Date.parse(deleteTarget.reset_at);
    if (!Number.isFinite(resetTime) || Date.now() < resetTime + 60_000) {
      setErrorMsg('Cadangan reset baru dapat dihapus setelah 1 menit.');
      setClockNow(Date.now());
      return;
    }

    setDeleteBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const response = await adminDeleteExamAttemptReset(deleteTarget.reset_id);
      setSuccessMsg(response.result.message);
      setDeleteTarget(null);
      setDeleteConfirmText('');
      await loadPendingResets();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus cadangan Undo.');
      await loadPendingResets();
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-[#1D2939]">Penilaian Otomatis & Koreksi Manual</h1>
        <p className="mt-1 text-sm text-[#5B6778]">
          Soal objektif dinilai otomatis. Periksa jawaban isian singkat dan uraian di sini, lalu berikan skor manual. Saran rubrik Gemini tersedia khusus untuk uraian.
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

      {isAdmin && (
        <section className="rounded-2xl border border-[#E5EBF0] bg-white p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#1D2939]">Reset Ujian dan Undo</h2>
              <p className="mt-1 text-xs text-[#667085]">
                Undo tersedia sampai Admin menghapus cadangan. Tombol Hapus muncul setelah 1 menit sejak reset.
              </p>
            </div>
            <span className="rounded-full bg-[#FFF4E5] px-2.5 py-1 text-[11px] font-semibold text-[#9A5B00]">
              Khusus Admin
            </span>
          </div>

          {pendingResets.length === 0 ? (
            <p className="text-xs text-[#667085]">Belum ada reset yang menunggu kemungkinan Undo.</p>
          ) : (
            <div className="divide-y divide-[#EEF2F6]">
              {pendingResets.map((reset) => (
                <div key={reset.reset_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#1D2939]">{reset.student_name}</p>
                    <p className="text-xs text-[#667085]">{reset.exam_title}</p>
                    <p className="mt-0.5 text-[11px] text-[#98A2B3]">{formatDateTimeId(reset.reset_at)}</p>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {reset.undo_available ? (
                      <button
                        type="button"
                        onClick={() => setUndoTarget(reset)}
                        disabled={undoBusy || deleteBusy}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs font-semibold text-[#344054] hover:bg-[#F8FAFC] disabled:opacity-50"
                      >
                        <Undo2 className="h-3.5 w-3.5" />
                        Undo
                      </button>
                    ) : (
                      <span className="max-w-[190px] text-right text-[11px] text-[#9A6700]">
                        Undo tidak tersedia karena aktivitas ujian sudah berubah.
                      </span>
                    )}
                    {Number.isFinite(Date.parse(reset.reset_at)) &&
                      clockNow >= Date.parse(reset.reset_at) + 60_000 && (
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteTarget(reset);
                            setDeleteConfirmText('');
                          }}
                          disabled={deleteBusy || undoBusy}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#F2C7C2] px-3 py-2 text-xs font-semibold text-[#B42318] hover:bg-[#FFF5F3] disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Hapus
                        </button>
                      )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <section className="rounded-2xl border border-[#E5EBF0] bg-white p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-[#1D2939]">Kirim Nilai kepada Siswa</h2>
            <p className="mt-1 text-xs text-[#667085]">
              Nilai dapat dikirim setelah semua soal isian dan uraian selesai dikoreksi. Pengiriman dilakukan per siswa dan mata pelajaran.
            </p>
          </div>
          <select
            value={publishSubjectFilter}
            onChange={(event) => setPublishSubjectFilter(event.target.value)}
            className="rounded-xl border border-[#E5EBF0] bg-white px-3 py-2 text-xs font-medium"
          >
            <option value="all">Semua Mata Pelajaran</option>
            {publishSubjects.map((subject) => (
              <option key={subject.id} value={subject.id}>{subject.name}</option>
            ))}
          </select>
        </div>

        {filteredPublishAttempts.length === 0 ? (
          <p className="rounded-xl bg-[#F8FAFC] p-4 text-xs text-[#667085]">
            Belum ada nilai final pada mata pelajaran ini. Selesaikan seluruh koreksi terlebih dahulu.
          </p>
        ) : (
          <div className="divide-y divide-[#EEF2F6]">
            {filteredPublishAttempts.map((attempt) => {
              const grade = attempt.grade!;
              const subjectName = attempt.exam?.subject?.name || 'Umum';
              const account = attempt.student?.username || attempt.student?.nisn_nip || attempt.student?.email || 'Akun siswa';
              return (
                <div key={attempt.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#1D2939]">{attempt.student?.full_name || 'Siswa'}</p>
                    <p className="text-xs text-[#667085]">{subjectName} · {attempt.exam?.title || 'Ujian'}</p>
                    <p className="mt-1 text-[11px] text-[#667085]">
                      Akun: <span className="font-mono">{account}</span> · Nilai: <span className="font-mono font-bold text-[#1D2939]">{grade.final_score}</span>
                    </p>
                  </div>
                  {grade.published_at ? (
                    <span className="text-xs font-semibold text-[#1E6B5E]">
                      Sudah dikirim · {formatDateTimeId(grade.published_at)}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handlePublishResult(attempt)}
                      disabled={publishingId === attempt.id}
                      className="inline-flex items-center gap-2 rounded-xl bg-[#2E7D71] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#24685E] disabled:opacity-50"
                    >
                      <Send className="h-3.5 w-3.5" />
                      {publishingId === attempt.id ? 'Mengirim...' : 'Kirim Nilai'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-5 rounded-3xl bg-white border border-[#E5EBF0] overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E5EBF0]">
            <h2 className="text-sm font-bold text-[#1D2939]">Antrean Hasil Ujian Siswa</h2>
          </div>

          {loading ? (
            <p className="p-5 text-xs text-[#5B6778]">Memuat antrean...</p>
          ) : attempts.length === 0 ? (
            <p className="p-6 text-xs text-[#5B6778] text-center">
              Belum ada ujian yang dikumpulkan siswa.
            </p>
          ) : (
            <div className="divide-y divide-[#EEF2F6] max-h-[540px] overflow-y-auto cbt-scroll">
              {attempts.map((att) => {
                const active = selectedAttempt?.id === att.id;
                return (
                  <div key={att.id} className="px-5 py-4 hover:bg-[#F8FAFC]">
                    <button
                      type="button"
                      onClick={() => void openAttempt(att)}
                      className={`w-full text-left cursor-pointer ${active ? 'opacity-80' : ''}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-[#1D2939] truncate">
                          {att.student?.full_name || 'Siswa'}
                        </p>
                        <span
                          className={`text-xs font-semibold whitespace-nowrap ${
                            att.status === 'dikumpulkan' ? 'text-[#9A6D00]' : 'text-[#1E6B5E]'
                          }`}
                        >
                          {att.status === 'dikumpulkan' ? 'Perlu Koreksi' : 'Dinilai'}
                        </span>
                      </div>
                      <p className="text-xs text-[#5B6778] mt-0.5 truncate">{att.exam?.title}</p>
                      <p className="text-[11px] text-[#667085] font-mono tabular-nums mt-1">
                        Nilai Hasil Koreksi: {att.grade?.final_score ?? 'Menunggu koreksi'} · {formatDateTimeId(att.submitted_at)}
                      </p>
                    </button>
                    {isAdmin && (
                      <div className="mt-2 flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            setResetTarget(att);
                            setResetConfirmText('');
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#F2C7C2] px-3 py-1.5 text-[11px] font-semibold text-[#B42318] hover:bg-[#FFF5F3]"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Reset Nilai/Ujian
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-7 space-y-4">
          {!selectedAttempt ? (
            <div className="rounded-3xl bg-white border border-[#E5EBF0] p-10 text-center text-sm text-[#5B6778]">
              Pilih salah satu hasil ujian siswa di sebelah kiri untuk meninjau skor atau mengoreksi jawaban isian singkat dan uraian.
            </div>
          ) : (
            <div className="rounded-3xl bg-white border border-[#E5EBF0] p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-[#EEF2F6]">
                <div>
                  <h2 className="text-base font-bold text-[#1D2939]">
                    {selectedAttempt.student?.full_name}
                  </h2>
                  <p className="text-xs text-[#5B6778]">{selectedAttempt.exam?.title}</p>
                </div>
                <div className="text-right font-mono tabular-nums text-xs">
                  <p className="text-[#5B6778]">
                    Otomatis: {selectedAttempt.grade?.auto_score ?? 0} · Manual: {selectedAttempt.grade?.manual_score ?? 0}
                  </p>
                  <p className="text-base font-bold text-[#1D2939]">
                    Nilai Akhir: {selectedAttempt.grade?.final_score ?? 'Menunggu koreksi'}
                  </p>
                </div>
              </div>

              {manualAnswers.length === 0 ? (
                <p className="text-xs text-[#5B6778]">
                  Paket ujian ini tidak memiliki butir isian singkat atau uraian yang perlu dikoreksi manual.
                </p>
              ) : (
                <div className="space-y-4">
                  {manualAnswers.map((ans, idx) => {
                    const isEssay = ans.question?.question_type === 'uraian';
                    return (
                      <div key={ans.id} className="rounded-2xl bg-[#F8FAFC] p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-xs font-semibold text-[#2E7D71]">
                            {isEssay ? 'Uraian' : 'Isian Singkat'} #{idx + 1} · Maks {ans.max_points} poin
                          </p>
                          {isEssay && (
                            <button
                              type="button"
                              onClick={() => void handleSuggestAi(ans)}
                              disabled={aiBusyId === ans.id}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[#2E7D71] hover:underline cursor-pointer disabled:opacity-50"
                            >
                              <Sparkles className="h-3.5 w-3.5" />
                              <span>{aiBusyId === ans.id ? 'Menilai...' : 'Saran Rubrik AI'}</span>
                            </button>
                          )}
                        </div>

                        <p className="text-sm font-medium text-[#1D2939]">{ans.question?.stem}</p>

                        <div className="rounded-xl bg-white border border-[#E5EBF0] p-3 text-xs text-[#334155] whitespace-pre-wrap">
                          {ans.answer_json?.text || '(Siswa tidak menuliskan jawaban)'}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                          <div>
                            <label className="block text-[11px] font-semibold mb-1">Skor (0–{ans.max_points})</label>
                            <input
                              type="number"
                              min={0}
                              max={ans.max_points}
                              step="0.5"
                              value={draftScores[ans.id] ?? 0}
                              onChange={(e) =>
                                setDraftScores((prev) => ({
                                  ...prev,
                                  [ans.id]: Number(e.target.value),
                                }))
                              }
                              className="w-full rounded-xl border border-[#E5EBF0] bg-white px-3 py-2 text-xs font-mono tabular-nums"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block text-[11px] font-semibold mb-1">Catatan Guru</label>
                            <input
                              type="text"
                              value={draftFeedback[ans.id] || ''}
                              onChange={(e) =>
                                setDraftFeedback((prev) => ({
                                  ...prev,
                                  [ans.id]: e.target.value,
                                }))
                              }
                              placeholder="Umpan balik singkat untuk siswa..."
                              className="w-full rounded-xl border border-[#E5EBF0] bg-white px-3 py-2 text-xs"
                            />
                          </div>
                          <button
                            type="button"
                            disabled={savingId === ans.id}
                            onClick={() => void handleSaveGrade(ans)}
                            className="rounded-xl bg-[#FA6D56] px-4 py-2 text-xs font-semibold text-white hover:bg-[#E5553E] disabled:opacity-50 cursor-pointer"
                          >
                            {savingId === ans.id ? 'Menyimpan...' : 'Simpan Skor'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {resetTarget && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#101828]/55 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="reset-exam-title"
            className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="rounded-xl bg-[#FFF0ED] p-2 text-[#B42318]">
                <ShieldAlert className="h-5 w-5" />
              </div>
              <div>
                <h2 id="reset-exam-title" className="text-base font-bold text-[#1D2939]">
                  Konfirmasi Reset Nilai/Ujian
                </h2>
                <p className="mt-1 text-xs text-[#667085]">
                  {resetTarget.student?.full_name || 'Siswa'} · {resetTarget.exam?.title || 'Ujian'}
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-[#F2C7C2] bg-[#FFF8F6] p-4 space-y-2 text-xs text-[#7A271A]">
              <p className="font-semibold">Perhatian: tindakan ini mengubah percobaan ujian yang sudah dikumpulkan.</p>
              <p>
                Jawaban, skor otomatis, skor manual, catatan koreksi, dan status pengumpulan pada percobaan aktif akan dikosongkan. Status ujian dikembalikan ke Berlangsung. Waktu pengerjaan mengikuti durasi paket dan batas akhir jadwal yang berlaku.
              </p>
              <p>
                Data sebelum reset disimpan untuk Undo. Undo hanya dapat dilakukan sebelum siswa mulai mengisi jawaban baru atau aktivitas ujian berubah.
              </p>
              <p>
                Paket ujian harus aktif dan jadwalnya masih berlangsung. Jika ujian sudah ditutup, Admin perlu mengaktifkan kembali paket dan mengatur jadwalnya terlebih dahulu.
              </p>
            </div>

            <div>
              <label htmlFor="reset-confirm-text" className="block text-xs font-semibold text-[#344054]">
                Ketik RESET untuk mengonfirmasi
              </label>
              <input
                id="reset-confirm-text"
                value={resetConfirmText}
                onChange={(e) => setResetConfirmText(e.target.value)}
                autoComplete="off"
                placeholder="RESET"
                className="mt-1.5 w-full rounded-xl border border-[#CBD5E1] px-3 py-2.5 text-sm outline-none focus:border-[#D92D20] focus:ring-2 focus:ring-[#FEE4E2]"
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setResetTarget(null);
                  setResetConfirmText('');
                }}
                disabled={resetBusy}
                className="rounded-xl border border-[#D0D5DD] px-4 py-2 text-xs font-semibold text-[#344054] hover:bg-[#F9FAFB]"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void handleResetExam()}
                disabled={resetBusy || resetConfirmText.trim().toUpperCase() !== 'RESET'}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#B42318] px-4 py-2 text-xs font-semibold text-white hover:bg-[#912018] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {resetBusy ? 'Mereset...' : 'Ya, Reset Ujian'}
              </button>
            </div>
          </div>
        </div>
      )}

      {undoTarget && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#101828]/55 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="undo-exam-title"
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="rounded-xl bg-[#EAF6F4] p-2 text-[#1E6B5E]">
                <Undo2 className="h-5 w-5" />
              </div>
              <div>
                <h2 id="undo-exam-title" className="text-base font-bold text-[#1D2939]">
                  Batalkan Reset?
                </h2>
                <p className="mt-1 text-xs text-[#667085]">
                  {undoTarget.student_name} · {undoTarget.exam_title}
                </p>
              </div>
            </div>
            <p className="text-sm text-[#475467]">
              Jawaban, nilai, catatan koreksi, dan status ujian sebelum reset akan dipulihkan.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setUndoTarget(null)}
                disabled={undoBusy}
                className="rounded-xl border border-[#D0D5DD] px-4 py-2 text-xs font-semibold text-[#344054] hover:bg-[#F9FAFB]"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void handleUndoExamReset()}
                disabled={undoBusy || !undoTarget.undo_available}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E6B5E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#17564B] disabled:opacity-50"
              >
                <Undo2 className="h-3.5 w-3.5" />
                {undoBusy ? 'Memulihkan...' : 'Ya, Pulihkan'}
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#101828]/55 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-reset-title"
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="rounded-xl bg-[#FFF0ED] p-2 text-[#B42318]">
                <Trash2 className="h-5 w-5" />
              </div>
              <div>
                <h2 id="delete-reset-title" className="text-base font-bold text-[#1D2939]">
                  Hapus Cadangan Undo?
                </h2>
                <p className="mt-1 text-xs text-[#667085]">
                  {deleteTarget.student_name} · {deleteTarget.exam_title}
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-[#F2C7C2] bg-[#FFF8F6] p-4 space-y-2 text-xs text-[#7A271A]">
              <p className="font-semibold">Cadangan sebelum reset akan dihapus permanen.</p>
              <p>
                Jawaban lama, nilai, dan catatan koreksi yang disimpan untuk Undo tidak dapat dipulihkan lagi. Data ujian yang sedang berlangsung tidak akan diubah.
              </p>
            </div>

            <div>
              <label htmlFor="delete-reset-confirm-text" className="block text-xs font-semibold text-[#344054]">
                Ketik HAPUS untuk mengonfirmasi
              </label>
              <input
                id="delete-reset-confirm-text"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                autoComplete="off"
                placeholder="HAPUS"
                className="mt-1.5 w-full rounded-xl border border-[#CBD5E1] px-3 py-2.5 text-sm outline-none focus:border-[#D92D20] focus:ring-2 focus:ring-[#FEE4E2]"
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setDeleteTarget(null);
                  setDeleteConfirmText('');
                }}
                disabled={deleteBusy}
                className="rounded-xl border border-[#D0D5DD] px-4 py-2 text-xs font-semibold text-[#344054] hover:bg-[#F9FAFB]"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteExamReset()}
                disabled={deleteBusy || deleteConfirmText.trim().toUpperCase() !== 'HAPUS'}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#B42318] px-4 py-2 text-xs font-semibold text-white hover:bg-[#912018] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {deleteBusy ? 'Menghapus...' : 'Ya, Hapus Permanen'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
