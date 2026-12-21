import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Sparkles } from 'lucide-react';
import type { ExamAnswerItem, ExamAttemptItem } from '../types/cbt';
import { saveManualGradeViaServer, suggestEssayGradeViaServer } from '../lib/api';
import { supabase } from '../lib/supabase';
import { formatDateTimeId } from '../lib/utils';

export function GradingModule() {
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

  const loadQueue = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const { data, error } = await supabase
        .from('exam_attempts')
        .select(
          '*, student:profiles(full_name, email, nisn_nip, class_id), exam:exams(title, kkm, duration_minutes, subject:subjects(name, accent_color))',
        )
        .in('status', ['dikumpulkan', 'dinilai'])
        .order('submitted_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      setAttempts((data || []) as ExamAttemptItem[]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat antrean koreksi.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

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
      await saveManualGradeViaServer({
        attemptId: selectedAttempt.id,
        answerId: ans.id,
        scoreAwarded: Number(draftScores[ans.id] ?? 0),
        teacherFeedback: draftFeedback[ans.id] || '',
      });
      setSuccessMsg('Skor isian singkat/uraian disimpan dan nilai akhir ujian telah dihitung ulang.');
      await loadQueue();
      await openAttempt(selectedAttempt);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan koreksi manual.');
    } finally {
      setSavingId(null);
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
                  <button
                    key={att.id}
                    type="button"
                    onClick={() => void openAttempt(att)}
                    className={`w-full text-left px-5 py-4 hover:bg-[#F8FAFC] transition-colors cursor-pointer ${
                      active ? 'bg-[#EAF6F4]/60' : ''
                    }`}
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
                      Skor Sementara/Akhir: {att.final_score ?? 0} · {formatDateTimeId(att.submitted_at)}
                    </p>
                  </button>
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
                    Otomatis: {selectedAttempt.auto_score} · Manual: {selectedAttempt.manual_score}
                  </p>
                  <p className="text-base font-bold text-[#1D2939]">
                    Nilai Akhir: {selectedAttempt.final_score ?? 0}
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
    </div>
  );
}
