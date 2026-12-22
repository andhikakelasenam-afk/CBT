import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, ListChecks, Plus, Trash2, X } from 'lucide-react';
import type {
  ClassItem,
  ExamItem,
  ExamStatus,
  Profile,
  QuestionItem,
  SubjectItem,
} from '../types/cbt';
import { supabase } from '../lib/supabase';
import { EXAM_STATUS_LABELS, QUESTION_TYPE_LABELS } from '../lib/utils';

interface ExamManagementModuleProps {
  profile: Profile;
}

export function ExamManagementModule({ profile }: ExamManagementModuleProps) {
  const [exams, setExams] = useState<ExamItem[]>([]);
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [allQuestions, setAllQuestions] = useState<QuestionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Create exam state
  const [title, setTitle] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [classId, setClassId] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [questionCount, setQuestionCount] = useState(10);
  const [kkm, setKkm] = useState(75);
  const [tokenCode, setTokenCode] = useState('');
  const [randomizeQuestions, setRandomizeQuestions] = useState(true);
  const [randomizeOptions, setRandomizeOptions] = useState(true);
  const [creating, setCreating] = useState(false);

  // Attach questions modal
  const [attachExam, setAttachExam] = useState<ExamItem | null>(null);
  const [selectedQuestionIds, setSelectedQuestionIds] = useState<Set<string>>(new Set());
  const [savingAttach, setSavingAttach] = useState(false);

  const attachableQuestions = attachExam
    ? allQuestions.filter((question) => question.subject_id === attachExam.subject_id)
    : [];
  const allAttachableSelected =
    attachableQuestions.length > 0 && attachableQuestions.every((question) => selectedQuestionIds.has(question.id));

  const loadData = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [eRes, sRes, cRes, qRes] = await Promise.all([
        supabase
          .from('exams')
          .select('*, subject:subjects(name, code, short_label, accent_color), school_class:classes(name)')
          .order('created_at', { ascending: false }),
        supabase.from('subjects').select('*').order('name'),
        supabase.from('classes').select('*').order('name'),
        supabase.from('questions').select('id, subject_id, question_type, stem, points').order('created_at', { ascending: false }),
      ]);
      if (eRes.error) throw eRes.error;
      const eqCountsRes = await supabase.from('exam_questions').select('exam_id');
      const countMap = new Map<string, number>();
      if (!eqCountsRes.error && eqCountsRes.data) {
        for (const r of eqCountsRes.data as Array<{ exam_id: string }>) {
          countMap.set(r.exam_id, (countMap.get(r.exam_id) || 0) + 1);
        }
      }

      const subjList = (sRes.data || []) as SubjectItem[];
      setExams(
        ((eRes.data || []) as ExamItem[]).map((ex) => ({
          ...ex,
          exam_questions_count: countMap.get(ex.id) || 0,
        })),
      );
      setSubjects(subjList);
      setClasses((cRes.data || []) as ClassItem[]);
      setAllQuestions((qRes.data || []) as QuestionItem[]);
      if (!subjectId && subjList.length > 0) setSubjectId(subjList[0].id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat paket ujian.');
    } finally {
      setLoading(false);
    }
  }, [subjectId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateExam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !subjectId) return;
    setCreating(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const { error } = await supabase.from('exams').insert({
        title: title.trim(),
        subject_id: subjectId,
        class_id: classId || null,
        duration_minutes: Math.max(5, Math.min(300, durationMinutes)),
        question_count: Math.max(1, Math.min(200, questionCount)),
        kkm: Math.max(0, Math.min(100, kkm)),
        token_code: tokenCode.trim().toUpperCase() || null,
        randomize_questions: randomizeQuestions,
        randomize_options: randomizeOptions,
        status: 'draft',
        created_by: profile.id,
      });
      if (error) throw error;
      setTitle('');
      setTokenCode('');
      setSuccessMsg('Paket ujian berhasil dibuat sebagai draf. Pasang butir soal sebelum mengaktifkan.');
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat paket ujian.');
    } finally {
      setCreating(false);
    }
  };

  const openAttachModal = async (exam: ExamItem) => {
    if (!supabase) return;
    setAttachExam(exam);
    const { data } = await supabase
      .from('exam_questions')
      .select('question_id')
      .eq('exam_id', exam.id);
    setSelectedQuestionIds(new Set(((data || []) as Array<{ question_id: string }>).map((d) => d.question_id)));
  };

  const handleSaveAttachments = async () => {
    if (!supabase || !attachExam) return;
    setSavingAttach(true);
    setErrorMsg(null);
    try {
      const { error: delErr } = await supabase
        .from('exam_questions')
        .delete()
        .eq('exam_id', attachExam.id);
      if (delErr) throw delErr;

      const ids = Array.from(selectedQuestionIds);
      if (ids.length > 0) {
        const rows = ids.map((qid, idx) => {
          const q = allQuestions.find((x) => x.id === qid);
          return {
            exam_id: attachExam.id,
            question_id: qid,
            order_index: idx,
            weight: Number(q?.points) || 10,
          };
        });
        const { error: insErr } = await supabase.from('exam_questions').insert(rows);
        if (insErr) throw insErr;
      }

      setAttachExam(null);
      setSuccessMsg(`Berhasil memasang ${ids.length} soal ke paket "${attachExam.title}".`);
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan daftar soal ujian.');
    } finally {
      setSavingAttach(false);
    }
  };

  const handleChangeStatus = async (exam: ExamItem, nextStatus: ExamStatus) => {
    if (!supabase) return;
    if (nextStatus === 'aktif' && (exam.exam_questions_count || 0) === 0) {
      setErrorMsg('Pasang minimal 1 butir soal terlebih dahulu sebelum mengaktifkan ujian.');
      return;
    }
    const { error } = await supabase.from('exams').update({ status: nextStatus }).eq('id', exam.id);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    await loadData();
  };

  const handleDeleteExam = async (id: string) => {
    if (!supabase) return;
    const { error } = await supabase.from('exams').delete().eq('id', id);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    await loadData();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-[#1D2939]">Paket Ujian & Jumlah Soal Fleksibel</h1>
        <p className="mt-1 text-sm text-[#5B6778]">
          Atur jumlah soal yang diujikan per siswa, durasi berbasis server, pengacakan soal/opsi, KKM, dan token ujian.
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
          onSubmit={handleCreateExam}
          className="lg:col-span-4 rounded-3xl bg-white border border-[#E5EBF0] p-6 space-y-4"
        >
          <h2 className="text-base font-bold text-[#1D2939] flex items-center gap-2">
            <Plus className="h-4 w-4 text-[#FA6D56]" />
            <span>Buat Paket Ujian</span>
          </h2>

          <div>
            <label className="block text-xs font-semibold mb-1">Judul Ujian</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Contoh: Sumatif Tengah Semester IPAS"
              className="w-full rounded-xl border border-[#E5EBF0] px-3 py-2 text-xs"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Mapel</label>
              <select
                value={subjectId}
                onChange={(e) => setSubjectId(e.target.value)}
                required
                className="w-full rounded-xl border border-[#E5EBF0] bg-white px-2.5 py-2 text-xs"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Kelas</label>
              <select
                value={classId}
                onChange={(e) => setClassId(e.target.value)}
                className="w-full rounded-xl border border-[#E5EBF0] bg-white px-2.5 py-2 text-xs"
              >
                <option value="">Semua Kelas</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-xs font-semibold mb-1">Jml Soal</label>
              <input
                type="number"
                min={1}
                max={200}
                value={questionCount}
                onChange={(e) => setQuestionCount(Number(e.target.value))}
                className="w-full rounded-xl border border-[#E5EBF0] px-2.5 py-2 text-xs font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Menit</label>
              <input
                type="number"
                min={5}
                max={300}
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(Number(e.target.value))}
                className="w-full rounded-xl border border-[#E5EBF0] px-2.5 py-2 text-xs font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">KKM</label>
              <input
                type="number"
                min={0}
                max={100}
                value={kkm}
                onChange={(e) => setKkm(Number(e.target.value))}
                className="w-full rounded-xl border border-[#E5EBF0] px-2.5 py-2 text-xs font-mono tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">Token Ujian (Opsional)</label>
            <input
              type="text"
              value={tokenCode}
              onChange={(e) => setTokenCode(e.target.value.toUpperCase())}
              placeholder="Contoh: SD6IPA"
              className="w-full rounded-xl border border-[#E5EBF0] px-3 py-2 text-xs font-mono uppercase"
            />
          </div>

          <div className="space-y-2 text-xs text-[#475467]">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={randomizeQuestions}
                onChange={(e) => setRandomizeQuestions(e.target.checked)}
              />
              <span>Acak urutan & pemilihan soal per siswa</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={randomizeOptions}
                onChange={(e) => setRandomizeOptions(e.target.checked)}
              />
              <span>Acak urutan opsi jawaban PG</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={creating}
            className="w-full rounded-xl bg-[#FA6D56] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#E5553E] disabled:opacity-50 cursor-pointer"
          >
            {creating ? 'Menyimpan...' : 'Simpan Paket Ujian'}
          </button>
        </form>

        <div className="lg:col-span-8 space-y-3">
          {loading ? (
            <p className="text-xs text-[#5B6778]">Memuat paket ujian...</p>
          ) : exams.length === 0 ? (
            <div className="rounded-3xl bg-white border border-[#E5EBF0] p-10 text-center text-sm text-[#5B6778]">
              Belum ada paket ujian tersimpan di Supabase.
            </div>
          ) : (
            exams.map((ex) => (
              <div
                key={ex.id}
                className="rounded-3xl bg-white border border-[#E5EBF0] p-5 flex flex-wrap items-center justify-between gap-4"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#5B6778]">
                    <span className="font-semibold text-[#2E7D71]">{EXAM_STATUS_LABELS[ex.status]}</span>
                    <span aria-hidden="true">·</span>
                    <span>{ex.subject?.name || 'Umum'}</span>
                    <span aria-hidden="true">·</span>
                    <span>{ex.school_class?.name || 'Semua Kelas'}</span>
                    {ex.token_code && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono font-semibold text-[#1D2939]">Token: {ex.token_code}</span>
                      </>
                    )}
                  </div>
                  <h3 className="text-sm font-bold text-[#1D2939]">{ex.title}</h3>
                  <p className="text-xs text-[#5B6778] tabular-nums">
                    Ditampilkan {ex.question_count} dari {ex.exam_questions_count || 0} soal terpasang · {ex.duration_minutes} menit · KKM {ex.kkm}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void openAttachModal(ex)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#EAF6F4] px-3 py-2 text-xs font-semibold text-[#2E7D71] cursor-pointer whitespace-nowrap"
                  >
                    <ListChecks className="h-3.5 w-3.5" />
                    <span>Pilih Soal</span>
                  </button>

                  {ex.status === 'draft' ? (
                    <button
                      type="button"
                      onClick={() => void handleChangeStatus(ex, 'aktif')}
                      className="rounded-xl bg-[#4FB3A2] px-3 py-2 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
                    >
                      Aktifkan
                    </button>
                  ) : ex.status === 'aktif' ? (
                    <button
                      type="button"
                      onClick={() => void handleChangeStatus(ex, 'selesai')}
                      className="rounded-xl bg-[#F2F5F7] px-3 py-2 text-xs font-semibold text-[#1D2939] cursor-pointer whitespace-nowrap"
                    >
                      Tutup
                    </button>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => void handleDeleteExam(ex.id)}
                    className="rounded-lg p-2 text-[#5B6778] hover:bg-[#FFF0ED] hover:text-[#DC4D36] cursor-pointer"
                    aria-label="Hapus ujian"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Attach questions modal */}
      {attachExam && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1D2939]/45 p-4">
          <div className="w-full max-w-2xl rounded-3xl bg-white p-6 shadow-2xl max-h-[88vh] flex flex-col">
            <div className="flex items-center justify-between pb-4 border-b border-[#E5EBF0]">
              <div>
                <h2 className="text-base font-bold text-[#1D2939]">Pilih Soal: {attachExam.title}</h2>
                <p className="text-xs text-[#5B6778] tabular-nums">
                  {selectedQuestionIds.size} dipilih (ujian akan mengambil {attachExam.question_count} soal per siswa)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAttachExam(null)}
                className="p-1.5 rounded-lg text-[#5B6778] hover:bg-[#F2F5F7] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 border-b border-[#E5EBF0] py-3">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-[#344054]">
                <input
                  type="checkbox"
                  checked={allAttachableSelected}
                  disabled={attachableQuestions.length === 0}
                  onChange={(e) => {
                    const shouldSelectAll = e.target.checked;
                    setSelectedQuestionIds((prev) => {
                      const next = new Set(prev);
                      attachableQuestions.forEach((question) => {
                        if (shouldSelectAll) next.add(question.id);
                        else next.delete(question.id);
                      });
                      return next;
                    });
                  }}
                  className="h-4 w-4 rounded border-[#D0D5DD] text-[#2E7D71] focus:ring-[#4FB3A2]"
                />
                <span>Centang semua soal</span>
              </label>
              <span className="text-[11px] tabular-nums text-[#667085]">
                {selectedQuestionIds.size} dari {attachableQuestions.length} dipilih
              </span>
            </div>

            <div className="flex-1 overflow-y-auto cbt-scroll divide-y divide-[#EEF2F6] py-2">
              {attachableQuestions
                .map((q) => {
                  const checked = selectedQuestionIds.has(q.id);
                  return (
                    <label
                      key={q.id}
                      className="flex items-start gap-3 py-3 px-2 hover:bg-[#F8FAFC] cursor-pointer rounded-xl"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setSelectedQuestionIds((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(q.id);
                            else next.delete(q.id);
                            return next;
                          });
                        }}
                        className="mt-1"
                      />
                      <div className="text-xs min-w-0">
                        <p className="font-semibold text-[#2E7D71]">
                          {QUESTION_TYPE_LABELS[q.question_type]} · {q.points} poin
                        </p>
                        <p className="text-[#1D2939] mt-0.5 line-clamp-2">{q.stem}</p>
                      </div>
                    </label>
                  );
                })}
              {allQuestions.filter((q) => q.subject_id === attachExam.subject_id).length === 0 && (
                <p className="py-8 text-center text-xs text-[#5B6778]">
                  Belum ada soal di bank soal untuk mata pelajaran ini.
                </p>
              )}
            </div>

            <div className="pt-4 border-t border-[#E5EBF0] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAttachExam(null)}
                className="rounded-xl border border-[#E5EBF0] px-4 py-2 text-xs font-semibold text-[#5B6778] cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void handleSaveAttachments()}
                disabled={savingAttach}
                className="rounded-xl bg-[#FA6D56] px-5 py-2 text-xs font-semibold text-white hover:bg-[#E5553E] disabled:opacity-50 cursor-pointer"
              >
                {savingAttach ? 'Menyimpan...' : 'Simpan Daftar Soal'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
