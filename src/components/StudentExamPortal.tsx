import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  Send,
  Save,
} from 'lucide-react';
import type {
  ChoiceOption,
  ExamAnswerItem,
  ExamAttemptItem,
  ExamItem,
  MatchingOptions,
  Profile,
  StudentAnswerPayload,
} from '../types/cbt';
import { supabase } from '../lib/supabase';
import {
  formatCountdown,
  formatDateTimeId,
  isSafeMediaUrl,
  QUESTION_TYPE_LABELS,
} from '../lib/utils';

interface StudentExamPortalProps {
  profile: Profile;
}

export function StudentExamPortal({ profile }: StudentExamPortalProps) {
  const [exams, setExams] = useState<ExamItem[]>([]);
  const [attemptsByExam, setAttemptsByExam] = useState<Record<string, ExamAttemptItem>>({});
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [tokenInputs, setTokenInputs] = useState<Record<string, string>>({});

  // Active Exam Runner state
  const [activeAttempt, setActiveAttempt] = useState<ExamAttemptItem | null>(null);
  const [activeExamTitle, setActiveExamTitle] = useState('');
  const [answers, setAnswers] = useState<ExamAnswerItem[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'offline'>('idle');
  const [answerSaveStatus, setAnswerSaveStatus] = useState<Record<string, 'pending' | 'saving' | 'saved' | 'offline'>>({});
  const [submitting, setSubmitting] = useState(false);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const autoSubmitTriggered = useRef(false);
  const saveTimers = useRef<Record<string, number>>({});

  const loadList = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [eRes, aRes] = await Promise.all([
        supabase
          .from('exams')
          .select('*, subject:subjects(name, code, short_label, accent_color)')
          .in('status', ['aktif', 'selesai'])
          .order('created_at', { ascending: false }),
        supabase
          .from('exam_attempts')
          .select('*, grade:exam_attempt_grades(final_score, is_passed, published_at)')
          .eq('student_id', profile.id),
      ]);
      if (eRes.error) throw eRes.error;
      if (aRes.error) throw aRes.error;

      setExams((eRes.data || []) as ExamItem[]);
      const map: Record<string, ExamAttemptItem> = {};
      for (const att of (aRes.data || []) as ExamAttemptItem[]) {
        map[att.exam_id] = att;
      }
      setAttemptsByExam(map);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat daftar ujian.');
    } finally {
      setLoading(false);
    }
  }, [profile.id]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const openAttemptRunner = useCallback(async (attempt: ExamAttemptItem, examTitle: string) => {
    if (!supabase) return;
    setErrorMsg(null);
    const { data: ansRows, error } = await supabase
      .from('exam_answers')
      .select('*, question:questions(id, question_type, stem, image_url, image_alt, options_json, points)')
      .eq('attempt_id', attempt.id);
    if (error) {
      setErrorMsg(error.message);
      return;
    }

    const orderMap = new Map<string, number>();
    (attempt.question_order_json || []).forEach((qid, idx) => orderMap.set(qid, idx));
    // Kelompokkan soal hanya untuk tampilan akun siswa:
    // semua jenis pilihan ganda terlebih dahulu, lalu isian singkat, dan uraian terakhir.
    // Urutan acak yang sudah ditetapkan ujian tetap dipertahankan di dalam setiap kelompok.
    const getQuestionGroupOrder = (questionType?: string) => {
      if (questionType === 'isian_singkat') return 1;
      if (questionType === 'uraian') return 2;
      return 0;
    };
    const ordered = ((ansRows || []) as ExamAnswerItem[]).sort((a, b) => {
      const groupDifference =
        getQuestionGroupOrder(a.question?.question_type) -
        getQuestionGroupOrder(b.question?.question_type);
      if (groupDifference !== 0) return groupDifference;
      return (orderMap.get(a.question_id) ?? 999) - (orderMap.get(b.question_id) ?? 999);
    });

    autoSubmitTriggered.current = false;
    setActiveAttempt(attempt);
    setActiveExamTitle(examTitle);
    setAnswers(ordered);
    setCurrentIdx(0);
    setSaveState('idle');
    setAnswerSaveStatus({});

    const diffSec = Math.max(
      0,
      Math.floor((new Date(attempt.server_deadline_at).getTime() - Date.now()) / 1000),
    );
    setRemainingSeconds(diffSec);
  }, []);

  const handleStartOrResume = async (exam: ExamItem) => {
    if (!supabase) return;
    setErrorMsg(null);
    try {
      const { data, error } = await supabase.rpc('start_exam_attempt', {
        p_exam_id: exam.id,
        p_token_code: tokenInputs[exam.id] || null,
      });
      if (error) throw error;
      const attempt = data as ExamAttemptItem;
      if (attempt.status !== 'berlangsung') {
        await loadList();
        return;
      }
      await openAttemptRunner(attempt, exam.title);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memulai ujian.');
    }
  };

  const handleSubmitExam = useCallback(
    async (isAuto: boolean) => {
      if (!supabase || !activeAttempt || submitting) return;
      setSubmitting(true);
      setErrorMsg(null);
      try {
        // Flush pending debounced saves
        Object.values(saveTimers.current).forEach((t) => window.clearTimeout(t));
        saveTimers.current = {};

        const { data, error } = await supabase.rpc('submit_and_grade_attempt', {
          p_attempt_id: activeAttempt.id,
          p_is_auto: isAuto,
        });
        if (error) throw error;

        const submittedAttempt = data as ExamAttemptItem;
        setActiveAttempt(null);
        setAnswers([]);
        setConfirmSubmitOpen(false);
        setAttemptsByExam((prev) => ({ ...prev, [submittedAttempt.exam_id]: submittedAttempt }));
        await loadList();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Gagal mengumpulkan jawaban ujian.');
      } finally {
        setSubmitting(false);
      }
    },
    [activeAttempt, submitting, loadList],
  );

  // Server-anchored countdown timer + auto-submit
  useEffect(() => {
    if (!activeAttempt) return;
    const interval = window.setInterval(() => {
      const secLeft = Math.max(
        0,
        Math.floor((new Date(activeAttempt.server_deadline_at).getTime() - Date.now()) / 1000),
      );
      setRemainingSeconds(secLeft);
      if (secLeft <= 0 && !autoSubmitTriggered.current) {
        autoSubmitTriggered.current = true;
        void handleSubmitExam(true);
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [activeAttempt, handleSubmitExam]);

  // Track tab switching count honestly
  useEffect(() => {
    if (!activeAttempt || !supabase) return;
    const onVis = () => {
      if (document.hidden && activeAttempt && supabase) {
        const nextCount = (activeAttempt.tab_switch_count || 0) + 1;
        setActiveAttempt((prev) => (prev ? { ...prev, tab_switch_count: nextCount } : null));
        void supabase
          .from('exam_attempts')
          .update({ tab_switch_count: nextCount })
          .eq('id', activeAttempt.id);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [activeAttempt]);

  const persistAnswer = useCallback(
    async (answerRowId: string, payload: StudentAnswerPayload | null, isFlagged: boolean) => {
      if (!supabase) return;
      setSaveState('saving');
      setAnswerSaveStatus((prev) => ({ ...prev, [answerRowId]: 'saving' }));
      try {
        const { error } = await supabase
          .from('exam_answers')
          .update({
            answer_json: payload,
            is_flagged: isFlagged,
            saved_at: new Date().toISOString(),
          })
          .eq('id', answerRowId);

        if (error) throw error;
        setSaveState('saved');
        setAnswerSaveStatus((prev) => ({ ...prev, [answerRowId]: 'saved' }));
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Periksa koneksi internet Anda.';
        setSaveState('offline');
        setAnswerSaveStatus((prev) => ({ ...prev, [answerRowId]: 'offline' }));
        setErrorMsg(`Jawaban gagal disimpan: ${message}`);
      }
    },
    [],
  );

  const updateCurrentAnswer = (
    answerRow: ExamAnswerItem,
    nextPayload: StudentAnswerPayload | null,
    nextFlagged = answerRow.is_flagged,
  ) => {
    setAnswers((prev) =>
      prev.map((row) =>
        row.id === answerRow.id ? { ...row, answer_json: nextPayload, is_flagged: nextFlagged } : row,
      ),
    );
    setAnswerSaveStatus((prev) => ({ ...prev, [answerRow.id]: 'pending' }));

    const prevTimer = saveTimers.current[answerRow.id];
    if (prevTimer) window.clearTimeout(prevTimer);
    saveTimers.current[answerRow.id] = window.setTimeout(() => {
      delete saveTimers.current[answerRow.id];
      void persistAnswer(answerRow.id, nextPayload, nextFlagged);
    }, 350);
  };

  const handleSaveAnswer = async (answerRow: ExamAnswerItem) => {
    const pendingTimer = saveTimers.current[answerRow.id];
    if (pendingTimer) window.clearTimeout(pendingTimer);
    delete saveTimers.current[answerRow.id];
    await persistAnswer(answerRow.id, answerRow.answer_json, answerRow.is_flagged);
  };

  // ==================== EXAM RUNNER UI ====================
  if (activeAttempt && answers.length > 0) {
    const current = answers[currentIdx];
    const q = current.question;
    const isUrgent = remainingSeconds <= 300;
    const answeredCount = answers.filter((a) => {
      const p = a.answer_json;
      if (!p) return false;
      if (p.value && p.value.trim()) return true;
      if (p.values && p.values.length > 0) return true;
      if (p.text && p.text.trim()) return true;
      if (p.pairs && Object.keys(p.pairs).length > 0) return true;
      return false;
    }).length;

    return (
      <div className="space-y-5">
        {/* Exam header bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl bg-white border border-[#E5EBF0] px-5 py-4">
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-bold text-[#1D2939] truncate">{activeExamTitle}</h1>
            <p className="text-xs text-[#5B6778] tabular-nums">
              Soal {currentIdx + 1} dari {answers.length} · Terjawab {answeredCount}/{answers.length} ·{' '}
              {saveState === 'saving'
                ? 'Menyimpan ke Supabase...'
                : saveState === 'saved'
                  ? 'Tersimpan'
                  : saveState === 'offline'
                    ? 'Gagal simpan — periksa koneksi'
                    : 'Auto-save aktif'}
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div
              className={`flex items-center gap-2 rounded-xl px-4 py-2 font-mono text-sm font-bold tabular-nums ${
                isUrgent ? 'bg-[#FFF0ED] text-[#DC4D36]' : 'bg-[#EAF6F4] text-[#1E6B5E]'
              }`}
            >
              <Clock className="h-4 w-4" />
              <span>{formatCountdown(remainingSeconds)}</span>
            </div>

            <button
              type="button"
              onClick={() => setConfirmSubmitOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#FA6D56] px-4 py-2 text-xs font-semibold text-white hover:bg-[#E5553E] cursor-pointer whitespace-nowrap"
            >
              <Send className="h-3.5 w-3.5" />
              <span>Kumpulkan</span>
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="flex items-start gap-2 rounded-2xl bg-[#FFF0ED] border border-[#FA6D56]/40 p-3 text-xs text-[#B42318]">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Question Card */}
          <div className="lg:col-span-9 rounded-3xl bg-white border border-[#E5EBF0] p-6 sm:p-8 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#5B6778]">
              <span>
                Nomor {currentIdx + 1} · {q ? QUESTION_TYPE_LABELS[q.question_type] : 'Soal'} ·{' '}
                <span className="font-mono tabular-nums">{current.max_points} poin</span>
              </span>
              <button
                type="button"
                onClick={() => updateCurrentAnswer(current, current.answer_json, !current.is_flagged)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                  current.is_flagged ? 'bg-[#F6C422]/25 text-[#6B4E00]' : 'bg-[#F2F5F7] text-[#5B6778]'
                }`}
              >
                <Flag className="h-3.5 w-3.5" />
                <span>{current.is_flagged ? 'Ditandai Ragu' : 'Tandai Ragu'}</span>
              </button>
            </div>

            <div className="text-base sm:text-lg text-[#1D2939] leading-relaxed font-medium whitespace-pre-line">
              {q?.stem}
            </div>

            {q?.image_url && isSafeMediaUrl(q.image_url) && (
              <img
                src={q.image_url}
                alt={q.image_alt || 'Ilustrasi soal'}
                referrerPolicy="no-referrer"
                className="max-h-72 w-auto rounded-2xl border border-[#E5EBF0] bg-[#F8FAFC] object-contain"
              />
            )}

            {/* Dynamic Interactive Input by Question Type */}
            {q?.question_type === 'pg' && Array.isArray(q.options_json) && (
              <div className="space-y-2.5">
                {(q.options_json as ChoiceOption[]).map((opt) => {
                  const selected = current.answer_json?.value === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateCurrentAnswer(current, { value: opt.id })}
                      className={`w-full flex items-center gap-3.5 rounded-2xl border px-4 py-3.5 text-left text-sm transition-colors cursor-pointer ${
                        selected
                          ? 'border-[#4FB3A2] bg-[#EAF6F4] text-[#1D2939] font-semibold'
                          : 'border-[#E5EBF0] bg-white hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${
                          selected ? 'bg-[#4FB3A2] text-white' : 'bg-[#F2F5F7] text-[#475467]'
                        }`}
                      >
                        {opt.id}
                      </span>
                      <span>{opt.text}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {q?.question_type === 'pg_kompleks' && Array.isArray(q.options_json) && (
              <div className="space-y-2">
                <p className="text-xs font-medium text-[#475467]">Pilih semua jawaban yang benar:</p>
                <div className="space-y-1.5">
                  {(q.options_json as ChoiceOption[]).map((opt) => {
                    const curVals = current.answer_json?.values || [];
                    const selected = curVals.includes(opt.id);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => {
                          const nextVals = selected
                            ? curVals.filter((x) => x !== opt.id)
                            : [...curVals, opt.id];
                          updateCurrentAnswer(current, { values: nextVals });
                        }}
                        className={`w-full flex items-center gap-2.5 rounded-lg border px-3 py-2.5 text-left text-sm transition-colors cursor-pointer ${
                          selected
                            ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D2939]'
                            : 'border-[#CBD5E1] bg-white text-[#1D2939] hover:border-[#94A3B8] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border ${
                            selected
                              ? 'border-[#2563EB] bg-[#2563EB] text-white'
                              : 'border-[#94A3B8] bg-white'
                          }`}
                        >
                          {selected && <Check className="h-3 w-3" strokeWidth={3} />}
                        </span>
                        <span className="w-5 shrink-0 text-xs font-semibold text-[#475467]">{opt.id}.</span>
                        <span className="min-w-0">{opt.text}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {q?.question_type === 'benar_salah' && (
              <div className="grid grid-cols-2 gap-4">
                {[
                  { id: 'B', label: 'Benar' },
                  { id: 'S', label: 'Salah' },
                ].map((opt) => {
                  const selected = current.answer_json?.value === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateCurrentAnswer(current, { value: opt.id })}
                      className={`rounded-2xl border px-5 py-4 text-sm font-semibold transition-colors cursor-pointer ${
                        selected
                          ? 'border-[#4FB3A2] bg-[#EAF6F4] text-[#1E6B5E]'
                          : 'border-[#E5EBF0] bg-white hover:bg-[#F8FAFC]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            )}

            {q?.question_type === 'menjodohkan' && q.options_json && !Array.isArray(q.options_json) && (
              <div className="space-y-3">
                <p className="text-xs text-[#5B6778]">Cocokkan pernyataan kiri dengan pilihan kanan:</p>
                {((q.options_json as MatchingOptions).left || []).map((leftItem) => {
                  const pairs = current.answer_json?.pairs || {};
                  return (
                    <div
                      key={leftItem.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E5EBF0] p-3.5"
                    >
                      <span className="text-sm text-[#1D2939]">{leftItem.text}</span>
                      <select
                        value={pairs[leftItem.id] || ''}
                        onChange={(e) => {
                          updateCurrentAnswer(current, {
                            pairs: { ...pairs, [leftItem.id]: e.target.value },
                          });
                        }}
                        className="rounded-xl border border-[#E5EBF0] bg-white px-3 py-2 text-xs font-medium min-w-[180px]"
                      >
                        <option value="">-- Pilih pasangan --</option>
                        {((q.options_json as MatchingOptions).right || []).map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.text}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>
            )}

            {q?.question_type === 'isian_singkat' && (
              <input
                type="text"
                value={current.answer_json?.text || ''}
                onChange={(e) => updateCurrentAnswer(current, { text: e.target.value })}
                placeholder="Ketik jawaban singkat Anda di sini..."
                className="w-full rounded-2xl border border-[#CBD5E1] px-4 py-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4FB3A2]"
              />
            )}

            {q?.question_type === 'uraian' && (
              <textarea
                rows={5}
                value={current.answer_json?.text || ''}
                onChange={(e) => updateCurrentAnswer(current, { text: e.target.value })}
                placeholder="Tuliskan jawaban uraian lengkap dan jelas..."
                className="w-full rounded-2xl border border-[#CBD5E1] px-4 py-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4FB3A2]"
              />
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <p className="text-xs text-[#667085]" aria-live="polite">
                {answerSaveStatus[current.id] === 'saving'
                  ? 'Menyimpan jawaban soal ini...'
                  : answerSaveStatus[current.id] === 'saved'
                    ? 'Jawaban soal ini sudah tersimpan.'
                    : answerSaveStatus[current.id] === 'offline'
                      ? 'Belum tersimpan. Periksa koneksi lalu coba lagi.'
                      : 'Simpan jawaban soal ini kapan saja.'}
              </p>
              <button
                type="button"
                onClick={() => void handleSaveAnswer(current)}
                disabled={submitting || answerSaveStatus[current.id] === 'saving'}
                className="inline-flex items-center gap-2 rounded-xl bg-[#2E7D71] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#24685E] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {answerSaveStatus[current.id] === 'saved'
                  ? <CheckCircle2 className="h-4 w-4" />
                  : <Save className="h-4 w-4" />}
                {answerSaveStatus[current.id] === 'saving'
                  ? 'Menyimpan...'
                  : answerSaveStatus[current.id] === 'saved'
                    ? 'Tersimpan'
                    : 'Simpan Jawaban'}
              </button>
            </div>

            {/* Prev/Next Navigation */}
            <div className="flex items-center justify-between pt-4 border-t border-[#EEF2F6]">
              <button
                type="button"
                disabled={currentIdx === 0}
                onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5EBF0] px-4 py-2 text-xs font-semibold text-[#1D2939] disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
                <span>Sebelumnya</span>
              </button>

              <button
                type="button"
                disabled={currentIdx === answers.length - 1}
                onClick={() => setCurrentIdx((i) => Math.min(answers.length - 1, i + 1))}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#4FB3A2] px-4 py-2 text-xs font-semibold text-white disabled:opacity-40 cursor-pointer"
              >
                <span>Berikutnya</span>
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Question Grid Sidebar */}
          <aside className="lg:col-span-3 rounded-3xl bg-white border border-[#E5EBF0] p-5 space-y-4">
            <h2 className="text-sm font-bold text-[#1D2939]">Navigasi Nomor</h2>
            <div className="grid grid-cols-5 gap-2">
              {answers.map((a, idx) => {
                const isCur = idx === currentIdx;
                const p = a.answer_json;
                const hasAns = Boolean(
                  p &&
                    ((p.value && p.value.trim()) ||
                      (p.values && p.values.length > 0) ||
                      (p.text && p.text.trim()) ||
                      (p.pairs && Object.keys(p.pairs).length > 0)),
                );
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => setCurrentIdx(idx)}
                    className={`h-10 rounded-xl text-xs font-bold font-mono tabular-nums cursor-pointer transition-colors ${
                      isCur
                        ? 'ring-2 ring-[#1D2939] bg-[#EAF6F4] text-[#1D2939]'
                        : a.is_flagged
                          ? 'bg-[#F6C422]/40 text-[#1D2939]'
                          : hasAns
                            ? 'bg-[#4FB3A2] text-white'
                            : 'bg-[#F2F5F7] text-[#5B6778]'
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>
            <div className="space-y-1.5 text-[11px] text-[#5B6778] pt-2 border-t border-[#EEF2F6]">
              <p>Teal: Sudah dijawab</p>
              <p>Kuning: Ditandai ragu-ragu</p>
              <p>Abu-abu: Belum dijawab</p>
            </div>
          </aside>
        </div>

        {/* Confirm submit modal */}
        {confirmSubmitOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1D2939]/50 p-4">
            <div className="w-full max-w-md rounded-3xl bg-white p-6 space-y-4">
              <h3 className="text-lg font-bold text-[#1D2939]">Kumpulkan Jawaban Ujian?</h3>
              <p className="text-sm text-[#5B6778]">
                Anda telah menjawab <strong className="text-[#1D2939]">{answeredCount}</strong> dari{' '}
                <strong className="text-[#1D2939]">{answers.length}</strong> soal. Setelah dikumpulkan, jawaban tidak dapat diubah lagi.
              </p>
              <div className="flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setConfirmSubmitOpen(false)}
                  className="rounded-xl border border-[#E5EBF0] px-4 py-2 text-xs font-semibold text-[#5B6778] cursor-pointer"
                >
                  Kembali
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleSubmitExam(false)}
                  className="rounded-xl bg-[#FA6D56] px-5 py-2 text-xs font-semibold text-white hover:bg-[#E5553E] disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? 'Mengirim...' : 'Ya, Kumpulkan'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ==================== EXAM LISTING ====================
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-[#1D2939]">Ujian Saya</h1>
        <p className="mt-1 text-sm text-[#5B6778]">
          Pilih paket ujian aktif. Timer dan penilaian objektif diproses langsung di server Supabase.
        </p>
      </div>

      {errorMsg && (
        <div className="flex items-start gap-2 rounded-2xl bg-[#FFF0ED] border border-[#FA6D56]/40 p-4 text-xs text-[#B42318]">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {loading ? (
        <p className="text-xs text-[#5B6778]">Memuat daftar ujian aktif...</p>
      ) : exams.length === 0 ? (
        <div className="rounded-3xl bg-white border border-[#E5EBF0] p-10 text-center text-sm text-[#5B6778]">
          Belum ada ujian aktif untuk kelas Anda saat ini.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {exams.map((ex) => {
            const att = attemptsByExam[ex.id];
            const finished = att && att.status !== 'berlangsung';
            return (
              <div
                key={ex.id}
                className="rounded-3xl bg-white border border-[#E5EBF0] p-6 flex flex-col justify-between gap-4"
              >
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-[#2E7D71]">
                    {ex.subject?.name || 'Umum'} · {ex.question_count} soal · {ex.duration_minutes} menit · KKM {ex.kkm}
                  </p>
                  <h2 className="text-base font-bold text-[#1D2939]">{ex.title}</h2>
                  {finished && (
                    <div className="mt-2 rounded-2xl bg-[#EAF6F4] p-3 text-xs text-[#1E5C53] space-y-1">
                      <p className="font-semibold inline-flex items-center gap-1.5">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>
                          {att.grade?.published_at && att.grade.final_score !== null
                            ? `Nilai Akhir: ${att.grade.final_score} (${att.grade.is_passed ? 'Tuntas' : 'Perlu Remedial'})`
                            : att.status === 'dinilai'
                              ? 'Sudah dikoreksi · Menunggu guru mengirim nilai'
                              : 'Dikumpulkan · Menunggu koreksi guru'}
                        </span>
                      </p>
                      <p className="text-[11px]">
                        Waktu kumpul: {formatDateTimeId(att.submitted_at)}
                        {att.auto_submitted ? ' · Otomatis saat waktu habis' : ''}
                      </p>
                    </div>
                  )}
                </div>

                {!finished && ex.status === 'aktif' && (
                  <div className="flex flex-wrap items-center gap-2.5">
                    {ex.token_code && !att && (
                      <input
                        type="text"
                        value={tokenInputs[ex.id] || ''}
                        onChange={(e) =>
                          setTokenInputs((prev) => ({ ...prev, [ex.id]: e.target.value.toUpperCase() }))
                        }
                        placeholder="Masukkan token"
                        className="flex-1 min-w-[130px] rounded-xl border border-[#E5EBF0] px-3 py-2 text-xs font-mono uppercase"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => void handleStartOrResume(ex)}
                      className="rounded-xl bg-[#FA6D56] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#E5553E] cursor-pointer whitespace-nowrap"
                    >
                      {att ? 'Lanjutkan Ujian' : 'Mulai Ujian'}
                    </button>
                  </div>
                )}
                {!finished && ex.status !== 'aktif' && (
                  <p className="text-xs font-medium text-[#667085]">Ujian ini sudah ditutup dan tidak dapat dimulai.</p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
