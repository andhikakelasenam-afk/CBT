import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  CloudUpload,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  FileUp,
  Folder,
  FolderOpen,
  ImagePlus,
  Link2,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AnswerKeyJson,
  ChoiceOption,
  DifficultyLevel,
  MaterialItem,
  MatchingOptions,
  Profile,
  QuestionItem,
  QuestionOptionsJson,
  QuestionType,
  SubjectItem,
} from '../types/cbt';
import {
  generateQuestionsViaServer,
  importQuestionsViaServer,
  type GeneratedQuestionDraft,
  type ImportedQuestionDraft,
} from '../lib/api';
import { STORAGE_BUCKET, supabase } from '../lib/supabase';
import { DIFFICULTY_LABELS, isSafeMediaUrl, QUESTION_TYPE_LABELS } from '../lib/utils';

interface QuestionBankModuleProps {
  profile: Profile;
  searchQuery: string;
}

const ALL_TYPES: QuestionType[] = [
  'pg',
  'pg_kompleks',
  'benar_salah',
  'menjodohkan',
  'isian_singkat',
  'uraian',
];

export function QuestionBankModule({ profile, searchQuery }: QuestionBankModuleProps) {
  const [questions, setQuestions] = useState<QuestionItem[]>([]);
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [materials, setMaterials] = useState<MaterialItem[]>([]);
  const [filterType, setFilterType] = useState<QuestionType | 'all'>('all');
  const [filterSubject, setFilterSubject] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Manual editor modal
  const [editorOpen, setEditorOpen] = useState(false);
  const [qType, setQType] = useState<QuestionType>('pg');
  const [subjectId, setSubjectId] = useState('');
  const [materialId, setMaterialId] = useState('');
  const [difficulty, setDifficulty] = useState<DifficultyLevel>('sedang');
  const [topic, setTopic] = useState('');
  const [stem, setStem] = useState('');
  const [points, setPoints] = useState(10);
  const [imageUrl, setImageUrl] = useState('');
  const [imageAlt, setImageAlt] = useState('');
  const [uploadingImg, setUploadingImg] = useState(false);
  const [choices, setChoices] = useState<ChoiceOption[]>([
    { id: 'A', text: '' },
    { id: 'B', text: '' },
    { id: 'C', text: '' },
    { id: 'D', text: '' },
  ]);
  const [pgCorrect, setPgCorrect] = useState('A');
  const [pgComplexCorrect, setPgComplexCorrect] = useState<string[]>(['A']);
  const [bsCorrect, setBsCorrect] = useState<'B' | 'S'>('B');
  const [matchLeft, setMatchLeft] = useState<ChoiceOption[]>([
    { id: 'L1', text: '' },
    { id: 'L2', text: '' },
    { id: 'L3', text: '' },
  ]);
  const [matchRight, setMatchRight] = useState<ChoiceOption[]>([
    { id: 'R1', text: '' },
    { id: 'R2', text: '' },
    { id: 'R3', text: '' },
  ]);
  const [matchPairs, setMatchPairs] = useState<Record<string, string>>({ L1: 'R1', L2: 'R2', L3: 'R3' });
  const [acceptedShort, setAcceptedShort] = useState('');
  const [rubric, setRubric] = useState('');
  const [explanation, setExplanation] = useState('');
  const [saving, setSaving] = useState(false);

  // AI Gemini Generator modal
  const [aiOpen, setAiOpen] = useState(false);
  const [aiSubjectId, setAiSubjectId] = useState('');
  const [aiMaterialId, setAiMaterialId] = useState('');
  const [aiTopic, setAiTopic] = useState('');
  const [aiCount, setAiCount] = useState(5);
  const [aiDifficulty, setAiDifficulty] = useState<DifficultyLevel>('sedang');
  const [aiTypes, setAiTypes] = useState<QuestionType[]>(['pg', 'benar_salah', 'isian_singkat']);
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiDrafts, setAiDrafts] = useState<GeneratedQuestionDraft[]>([]);
  const [aiSavingAll, setAiSavingAll] = useState(false);

  // Import existing question papers from a local PDF or shared Google Drive PDF.
  const [importOpen, setImportOpen] = useState(false);
  const [importSourceMode, setImportSourceMode] = useState<'paper' | 'material'>('paper');
  const [importMode, setImportMode] = useState<'file' | 'drive'>('file');
  const [importMaterialId, setImportMaterialId] = useState('');
  const [importMaterialCount, setImportMaterialCount] = useState(10);
  const [importMaterialDifficulty, setImportMaterialDifficulty] = useState<DifficultyLevel>('sedang');
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importUrl, setImportUrl] = useState('');
  const [importSubjectId, setImportSubjectId] = useState('');
  const [importAiProvider, setImportAiProvider] = useState<'gemini' | 'cloudflare'>('gemini');
  const [importBusy, setImportBusy] = useState(false);
  const [importSaving, setImportSaving] = useState(false);
  const [importErrorMsg, setImportErrorMsg] = useState<string | null>(null);
  const [importNoticeMsg, setImportNoticeMsg] = useState<string | null>(null);
  const [importDrafts, setImportDrafts] = useState<Array<ImportedQuestionDraft & { included: boolean }>>([]);

  const loadData = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [qRes, sRes, mRes] = await Promise.all([
        supabase
          .from('questions')
          .select(
            '*, subject:subjects(name, code, accent_color), answer_key:question_answer_keys(answer_key_json, rubric, explanation)',
          )
          .order('created_at', { ascending: false }),
        supabase.from('subjects').select('*').order('name'),
        supabase.from('materials').select('id, title, subject_id, extracted_text, summary').order('created_at', { ascending: false }),
      ]);
      if (qRes.error) throw qRes.error;
      if (sRes.error) throw sRes.error;
      const subjList = (sRes.data || []) as SubjectItem[];
      setQuestions((qRes.data || []) as QuestionItem[]);
      setSubjects(subjList);
      setMaterials((mRes.data || []) as MaterialItem[]);
      if (!subjectId && subjList.length > 0) setSubjectId(subjList[0].id);
      if (!aiSubjectId && subjList.length > 0) setAiSubjectId(subjList[0].id);
      if (!importSubjectId && subjList.length > 0) setImportSubjectId(subjList[0].id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat bank soal.');
    } finally {
      setLoading(false);
    }
  }, [subjectId, aiSubjectId, importSubjectId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleImageUpload = async (file: File) => {
    if (!supabase) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setErrorMsg('Format gambar harus PNG, JPG, atau WebP.');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setErrorMsg('Ukuran gambar maksimal 4 MB.');
      return;
    }
    setUploadingImg(true);
    setErrorMsg(null);
    try {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const path = `question-images/${profile.id}/${Date.now()}_${safeName}`;
      const { error } = await supabase.storage.from(STORAGE_BUCKET).upload(path, file, {
        contentType: file.type,
      });
      if (error) throw error;
      const { data: signed } = await supabase.storage
        .from(STORAGE_BUCKET)
        .createSignedUrl(path, 60 * 60 * 24 * 365);
      if (signed?.signedUrl) {
        setImageUrl(signed.signedUrl);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengunggah gambar soal.');
    } finally {
      setUploadingImg(false);
    }
  };

  const resetForm = () => {
    setStem('');
    setTopic('');
    setImageUrl('');
    setImageAlt('');
    setAcceptedShort('');
    setRubric('');
    setExplanation('');
    setPoints(qType === 'uraian' ? 20 : 10);
    setChoices([
      { id: 'A', text: '' },
      { id: 'B', text: '' },
      { id: 'C', text: '' },
      { id: 'D', text: '' },
    ]);
  };

  const handleSaveManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !subjectId) return;
    if (imageUrl && !isSafeMediaUrl(imageUrl)) {
      setErrorMsg('URL gambar harus menggunakan protokol http:// atau https://.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      let optionsJson: QuestionOptionsJson = null;
      let answerKeyJson: AnswerKeyJson = {};

      if (qType === 'pg') {
        optionsJson = choices;
        answerKeyJson = { correct: pgCorrect };
      } else if (qType === 'pg_kompleks') {
        optionsJson = choices;
        answerKeyJson = { correct: pgComplexCorrect.length ? pgComplexCorrect : ['A'] };
      } else if (qType === 'benar_salah') {
        optionsJson = [
          { id: 'B', text: 'Benar' },
          { id: 'S', text: 'Salah' },
        ];
        answerKeyJson = { correct: bsCorrect };
      } else if (qType === 'menjodohkan') {
        optionsJson = { left: matchLeft, right: matchRight };
        answerKeyJson = { pairs: matchPairs };
      } else if (qType === 'isian_singkat') {
        optionsJson = null;
        answerKeyJson = {
          accepted: acceptedShort
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean),
          case_sensitive: false,
        };
      } else {
        optionsJson = null;
        answerKeyJson = {
          keywords: rubric
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean),
        };
      }

      const { data: inserted, error: qErr } = await supabase
        .from('questions')
        .insert({
          subject_id: subjectId,
          material_id: materialId || null,
          question_type: qType,
          difficulty,
          topic: topic.trim() || null,
          stem: stem.trim(),
          image_url: imageUrl.trim() || null,
          image_alt: imageAlt.trim() || null,
          options_json: optionsJson,
          points: Number(points) || 10,
          source: 'manual',
          created_by: profile.id,
        })
        .select('id')
        .single();

      if (qErr || !inserted) throw qErr || new Error('Gagal menyimpan soal.');

      const { error: kErr } = await supabase.from('question_answer_keys').insert({
        question_id: inserted.id,
        answer_key_json: answerKeyJson,
        rubric: rubric.trim() || null,
        explanation: explanation.trim() || null,
      });

      if (kErr) throw kErr;

      setFilterSubject(subjectId);
      setEditorOpen(false);
      resetForm();
      setSuccessMsg('Soal dan kunci jawaban terpisah berhasil disimpan ke Supabase.');
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan soal.');
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateAi = async () => {
    const subj = subjects.find((s) => s.id === aiSubjectId);
    if (!subj || !aiTopic.trim() || aiTypes.length === 0) {
      setErrorMsg('Pilih mata pelajaran, isi topik, dan pilih minimal 1 jenis soal.');
      return;
    }

    setAiGenerating(true);
    setErrorMsg(null);
    try {
      const materialText = materials.find((m) => m.id === aiMaterialId)?.extracted_text || '';
      const res = await generateQuestionsViaServer({
        subjectName: subj.name,
        topic: aiTopic.trim(),
        materialText,
        questionCount: aiCount,
        difficulty: aiDifficulty,
        questionTypes: aiTypes,
      });
      setAiDrafts(res.questions);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghasilkan soal dengan AI Gemini.');
    } finally {
      setAiGenerating(false);
    }
  };

  const handleSaveAiDrafts = async () => {
    if (!supabase || aiDrafts.length === 0 || !aiSubjectId) return;
    setAiSavingAll(true);
    setErrorMsg(null);
    try {
      for (const draft of aiDrafts) {
        const { data: q, error: qErr } = await supabase
          .from('questions')
          .insert({
            subject_id: aiSubjectId,
            material_id: aiMaterialId || null,
            question_type: draft.question_type,
            difficulty: draft.difficulty,
            topic: draft.topic,
            stem: draft.stem,
            options_json: draft.options_json,
            points: draft.points,
            source: 'ai_gemini',
            created_by: profile.id,
          })
          .select('id')
          .single();
        if (qErr || !q) throw qErr || new Error('Gagal menyimpan butir soal AI.');

        const { error: kErr } = await supabase.from('question_answer_keys').insert({
          question_id: q.id,
          answer_key_json: draft.answer_key_json,
          rubric: draft.rubric,
          explanation: draft.explanation,
        });
        if (kErr) throw kErr;
      }

      setFilterSubject(aiSubjectId);
      setSuccessMsg(`${aiDrafts.length} butir soal AI Gemini berhasil disimpan ke bank soal Supabase.`);
      setAiDrafts([]);
      setAiOpen(false);
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan draft soal AI.');
    } finally {
      setAiSavingAll(false);
    }
  };

  const handleImportQuestionPaper = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;

    const selectedSubject = subjects.find((subject) => subject.id === importSubjectId);
    if (!selectedSubject) {
      setImportErrorMsg('Pilih mata pelajaran untuk soal yang akan diimpor.');
      return;
    }
    if (importSourceMode === 'material') {
      const selectedMaterial = materials.find(
        (material) => material.id === importMaterialId && material.subject_id === importSubjectId,
      );
      if (!selectedMaterial) {
        setImportErrorMsg('Pilih materi dari Materi Online untuk mata pelajaran tersebut.');
        return;
      }
      const sourceText = [selectedMaterial.summary, selectedMaterial.extracted_text]
        .filter((value) => typeof value === 'string' && value.trim())
        .join('\n\n');
      if (sourceText.trim().length < 80) {
        setImportErrorMsg('Materi ini belum memiliki teks yang cukup untuk dibuat menjadi soal. Buka Materi Online dan periksa hasil pembacaan materinya.');
        return;
      }

      setImportBusy(true);
      setImportErrorMsg(null);
      setImportNoticeMsg(null);
      setErrorMsg(null);
      setSuccessMsg(null);
      try {
        const result = await generateQuestionsViaServer({
          subjectName: selectedSubject.name,
          topic: selectedMaterial.title,
          materialText: sourceText,
          questionCount: importMaterialCount,
          difficulty: importMaterialDifficulty,
          questionTypes: ALL_TYPES,
          autoDetectTypes: true,
        });
        if (!result.questions.length) {
          throw new Error('AI belum berhasil membuat soal dari materi ini. Coba pilih materi lain atau periksa isi materinya.');
        }
        setImportMaterialId(selectedMaterial.id);
        setImportDrafts(result.questions.map((question) => ({
          question_type: question.question_type,
          difficulty: question.difficulty,
          topic: question.topic || selectedMaterial.title,
          stem: question.stem,
          points: question.points,
          options_json: question.options_json,
          answer_key_json: question.answer_key_json,
          rubric: question.rubric,
          explanation: question.explanation,
          source_page: null,
          image_url: null,
          image_alt: null,
          has_illustration: false,
          needs_review: Boolean(question.needs_review),
          included: true,
        })));
        setImportNoticeMsg('Soal dibuat dari materi online: ' + selectedMaterial.title + '. Periksa kembali isi dan kunci jawaban sebelum menyimpan.');
        setSuccessMsg(result.questions.length + ' draf soal berhasil dibuat dari Materi Online.');
      } catch (err) {
        setImportErrorMsg(err instanceof Error ? err.message : 'Gagal membuat soal dari Materi Online.');
      } finally {
        setImportBusy(false);
      }
      return;
    }

    if (importMode === 'file' && !importFile) {
      setImportErrorMsg('Pilih file PDF dari komputer terlebih dahulu.');
      return;
    }
    if (importMode === 'drive' && !importUrl.trim()) {
      setImportErrorMsg('Masukkan tautan Google Drive terlebih dahulu.');
      return;
    }

    if (importFile && importFile.size > 8 * 1024 * 1024) {
      setImportErrorMsg('Ukuran PDF maksimal 8 MB.');
      return;
    }
    if (importFile && importFile.type !== 'application/pdf') {
      setImportErrorMsg('Untuk impor soal, gunakan file PDF. Dokumen Word/Google Docs dapat disimpan sebagai PDF terlebih dahulu.');
      return;
    }

    setImportBusy(true);
    setImportErrorMsg(null);
    setImportNoticeMsg(null);
    setErrorMsg(null);
    setSuccessMsg(null);
    let temporaryPath: string | null = null;

    try {
      let source: { storagePath?: string; sourceUrl?: string; fileName: string };
      if (importMode === 'file' && importFile) {
        const safeName = importFile.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        temporaryPath = `question-imports/${profile.id}/${Date.now()}_${safeName}`;
        const { error: uploadError } = await supabase.storage.from(STORAGE_BUCKET).upload(
          temporaryPath,
          importFile,
          { contentType: 'application/pdf', upsert: false },
        );
        if (uploadError) throw new Error('Gagal mengunggah PDF sementara: ' + uploadError.message);
        source = { storagePath: temporaryPath, fileName: importFile.name };
      } else {
        source = { sourceUrl: importUrl.trim(), fileName: 'soal-google-drive.pdf' };
      }

      const result = await importQuestionsViaServer({
        ...source,
        subjectName: selectedSubject.name,
        provider: importAiProvider,
      });
      setImportDrafts(result.questions.map((question) => ({ ...question, included: true })));
      setImportFile(null);
      const notices = [result.warning];
      if (importAiProvider === 'cloudflare') {
        notices.push('Mode Cloudflare cocok untuk PDF dengan lapisan teks. Untuk scan penuh, grafik, atau diagram yang sulit dibaca, gunakan Gemini dan periksa kembali hasilnya.');
      } else if (result.skippedPageScanImages > 0) {
        notices.push(result.skippedPageScanImages + ' halaman berupa scan penuh. Gambar pada halaman tersebut mungkin perlu ditambahkan manual saat meninjau soal.');
      }
      setImportNoticeMsg(notices.filter(Boolean).join(' '));
      setSuccessMsg(
        result.questionCount + ' soal berhasil dibaca dari ' + result.pageCount + ' halaman. Periksa draf sebelum menyimpannya.',
      );
    } catch (err) {
      setImportErrorMsg(err instanceof Error ? err.message : 'Gagal membaca soal dari PDF.');
    } finally {
      if (temporaryPath && supabase) {
        const { error: cleanupError } = await supabase.storage.from(STORAGE_BUCKET).remove([temporaryPath]);
        if (cleanupError) {
          setImportErrorMsg((prev) => [prev, 'File PDF sementara belum berhasil dibersihkan dari penyimpanan.'].filter(Boolean).join(' '));
        }
      }
      setImportBusy(false);
    }
  };

  const updateImportedDraft = (
    index: number,
    patch: Partial<ImportedQuestionDraft & { included: boolean }>,
  ) => {
    setImportDrafts((previous) =>
      previous.map((draft, currentIndex) =>
        currentIndex === index ? { ...draft, ...patch } : draft,
      ),
    );
  };

  const updateImportedOption = (draftIndex: number, optionIndex: number, text: string) => {
    setImportDrafts((previous) =>
      previous.map((draft, currentIndex) => {
        if (currentIndex !== draftIndex || !Array.isArray(draft.options_json)) return draft;
        const options = [...draft.options_json];
        options[optionIndex] = { ...options[optionIndex], text };
        return { ...draft, options_json: options };
      }),
    );
  };

  const updateImportedMatchingItem = (
    draftIndex: number,
    side: 'left' | 'right',
    itemIndex: number,
    text: string,
  ) => {
    setImportDrafts((previous) =>
      previous.map((draft, currentIndex) => {
        if (currentIndex !== draftIndex || !draft.options_json || Array.isArray(draft.options_json)) return draft;
        const matching = draft.options_json as MatchingOptions;
        const nextSide = [...matching[side]];
        nextSide[itemIndex] = { ...nextSide[itemIndex], text };
        return { ...draft, options_json: { ...matching, [side]: nextSide } };
      }),
    );
  };

  const updateImportedMatchingPair = (draftIndex: number, leftId: string, rightId: string) => {
    setImportDrafts((previous) =>
      previous.map((draft, currentIndex) => {
        if (currentIndex !== draftIndex) return draft;
        return {
          ...draft,
          answer_key_json: {
            ...draft.answer_key_json,
            pairs: { ...(draft.answer_key_json.pairs || {}), [leftId]: rightId },
          },
        };
      }),
    );
  };

  const handleImportDraftImage = async (index: number, file: File) => {
    if (!supabase) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setImportErrorMsg('Gambar soal harus PNG, JPG, atau WebP.');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setImportErrorMsg('Ukuran gambar maksimal 4 MB.');
      return;
    }
    try {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const path = `question-images/${profile.id}/imports/${Date.now()}_${safeName}`;
      const { error } = await supabase.storage.from(STORAGE_BUCKET).upload(path, file, {
        contentType: file.type,
        upsert: false,
      });
      if (error) throw error;
      const { data: signed, error: signedError } = await supabase.storage
        .from(STORAGE_BUCKET)
        .createSignedUrl(path, 60 * 60 * 24 * 365);
      if (signedError || !signed?.signedUrl) throw signedError || new Error('Gagal membuat tautan gambar.');
      updateImportedDraft(index, {
        image_url: signed.signedUrl,
        image_alt: file.name,
        has_illustration: true,
      });
    } catch (err) {
      setImportErrorMsg(err instanceof Error ? err.message : 'Gagal menambahkan gambar pada soal.');
    }
  };

  const handleSaveImportedQuestions = async () => {
    if (!supabase) return;
    const selectedDrafts = importDrafts.filter((draft) => draft.included && draft.stem.trim());
    if (selectedDrafts.length === 0 || !importSubjectId) {
      setErrorMsg('Pilih minimal satu soal yang akan disimpan.');
      return;
    }

    setImportSaving(true);
    setImportErrorMsg(null);
    setErrorMsg(null);
    const createdIds: string[] = [];
    try {
      for (const draft of selectedDrafts) {
        const { data: question, error: questionError } = await supabase
          .from('questions')
          .insert({
            subject_id: importSubjectId,
            material_id: importMaterialId || null,
            question_type: draft.question_type,
            difficulty: draft.difficulty,
            topic: draft.topic,
            stem: draft.stem.trim(),
            image_url: draft.image_url,
            image_alt: draft.image_alt,
            options_json: draft.options_json,
            points: draft.points,
            source: 'imported',
            created_by: profile.id,
          })
          .select('id')
          .single();

        if (questionError || !question) {
          throw questionError || new Error('Gagal menyimpan salah satu butir soal.');
        }
        createdIds.push(question.id);

        const { error: keyError } = await supabase.from('question_answer_keys').insert({
          question_id: question.id,
          answer_key_json: draft.answer_key_json,
          rubric: draft.rubric,
          explanation: draft.explanation,
        });
        if (keyError) throw keyError;
      }

      setFilterSubject(importSubjectId);
      setSuccessMsg(`${selectedDrafts.length} soal berhasil disimpan ke Bank Soal.`);
      setImportDrafts([]);
      setImportUrl('');
      setImportOpen(false);
      await loadData();
    } catch (err) {
      if (createdIds.length > 0) {
        await supabase.from('questions').delete().in('id', createdIds);
      }
      setImportErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan soal hasil impor.');
    } finally {
      setImportSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!supabase) return;
    const { error } = await supabase.from('questions').delete().eq('id', id);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    await loadData();
  };

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const matchesSearch = (question: QuestionItem) =>
    !normalizedSearch ||
    question.stem.toLowerCase().includes(normalizedSearch) ||
    (question.topic || '').toLowerCase().includes(normalizedSearch);

  const filtered = questions.filter((q) => {
    if (filterType !== 'all' && q.question_type !== filterType) return false;
    if (filterSubject !== 'all' && q.subject_id !== filterSubject) return false;
    if (!matchesSearch(q)) return false;
    return true;
  });

  const selectedSubject = subjects.find((subject) => subject.id === filterSubject) || null;
  const subjectQuestionCounts = subjects.map((subject) => ({
    ...subject,
    questionCount: questions.filter((question) =>
      question.subject_id === subject.id && matchesSearch(question),
    ).length,
  }));

  const openManualEditor = () => {
    if (filterSubject !== 'all') setSubjectId(filterSubject);
    setEditorOpen(true);
  };

  const openAiGenerator = () => {
    if (filterSubject !== 'all') setAiSubjectId(filterSubject);
    setAiOpen(true);
  };

  const openImportDialog = () => {
    if (filterSubject !== 'all') setImportSubjectId(filterSubject);
    setImportOpen(true);
    setImportDrafts([]);
    setImportSourceMode('paper');
    setImportMaterialId('');
    setImportFile(null);
    setImportUrl('');
    setImportErrorMsg(null);
    setImportNoticeMsg(null);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#1D2939]">Bank Soal (6 Jenis & Gambar)</h1>
          <p className="mt-1 text-sm text-[#5B6778]">
            Kunci jawaban disimpan di tabel terpisah <span className="font-mono">question_answer_keys</span> sehingga aman dari inspeksi browser siswa.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={openImportDialog}
            className="inline-flex items-center gap-2 rounded-xl bg-[#1713C7] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#2823D6] cursor-pointer whitespace-nowrap"
          >
            <FileUp className="h-4 w-4" />
            <span>Impor Soal</span>
          </button>
          <button
            type="button"
            onClick={openAiGenerator}
            className="inline-flex items-center gap-2 rounded-xl bg-[#4FB3A2] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#3B9687] cursor-pointer whitespace-nowrap"
          >
            <Sparkles className="h-4 w-4" />
            <span>Buat Soal AI Gemini</span>
          </button>
          <button
            type="button"
            onClick={openManualEditor}
            className="inline-flex items-center gap-2 rounded-xl bg-[#FA6D56] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#E5553E] cursor-pointer whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            <span>Tambah Manual</span>
          </button>
        </div>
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

      {/* Subject folders */}
      {filterSubject === 'all' ? (
        <section className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-[#1D2939]">Folder Mata Pelajaran</h2>
              <p className="mt-1 text-xs text-[#667085]">
                Pilih folder untuk melihat dan mengelola soal dalam satu mata pelajaran.
              </p>
            </div>
            <span className="text-xs tabular-nums text-[#667085]">
              {subjectQuestionCounts.reduce((total, subject) => total + subject.questionCount, 0)} soal ditemukan
            </span>
          </div>

          {loading ? (
            <div className="rounded-3xl border border-[#E5EBF0] bg-white p-6 text-xs text-[#667085]">
              Memuat folder mata pelajaran...
            </div>
          ) : subjects.length === 0 ? (
            <div className="rounded-3xl border border-[#E5EBF0] bg-white p-10 text-center text-sm text-[#667085]">
              Belum ada mata pelajaran yang dapat dijadikan folder.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {subjectQuestionCounts.map((subject) => (
                <button
                  key={subject.id}
                  type="button"
                  onClick={() => {
                    setFilterSubject(subject.id);
                    setFilterType('all');
                  }}
                  className="group flex min-h-28 items-center gap-4 rounded-2xl border border-[#E5EBF0] bg-white p-4 text-left transition hover:border-[#B8C4D4] hover:bg-[#F8FAFC] hover:shadow-sm"
                >
                  <span
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl"
                    style={{
                      backgroundColor: subject.accent_color ? `${subject.accent_color}18` : '#EEF2FF',
                      color: subject.accent_color || '#4F46E5',
                    }}
                  >
                    <Folder className="h-6 w-6" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold text-[#1D2939]">{subject.name}</span>
                    <span className="mt-1 block text-[11px] text-[#667085]">
                      {subject.questionCount} butir soal
                    </span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-[#98A2B3] transition group-hover:translate-x-0.5 group-hover:text-[#344054]" />
                </button>
              ))}
            </div>
          )}
        </section>
      ) : (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E5EBF0] bg-white p-4">
            <div className="flex min-w-0 items-center gap-3">
              <span
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
                style={{
                  backgroundColor: selectedSubject?.accent_color ? `${selectedSubject.accent_color}18` : '#EEF2FF',
                  color: selectedSubject?.accent_color || '#4F46E5',
                }}
              >
                <FolderOpen className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-[#1D2939]">{selectedSubject?.name || 'Mata Pelajaran'}</p>
                <p className="mt-0.5 text-[11px] text-[#667085]">
                  {filtered.length} butir soal
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setFilterSubject('all');
                setFilterType('all');
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5EBF0] bg-white px-3 py-2 text-xs font-semibold text-[#475467] hover:bg-[#F8FAFC]"
            >
              <ChevronLeft className="h-4 w-4" />
              Semua Folder
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="text-xs font-semibold text-[#475467]" htmlFor="question-type-filter">
              Saring jenis soal
            </label>
            <select
              id="question-type-filter"
              value={filterType}
              onChange={(e) => setFilterType(e.target.value as QuestionType | 'all')}
              className="rounded-xl border border-[#E5EBF0] bg-white px-3.5 py-2 text-xs font-medium text-[#1D2939]"
            >
              <option value="all">Semua Jenis Soal</option>
              {ALL_TYPES.map((t) => (
                <option key={t} value={t}>
                  {QUESTION_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
            <span className="ml-auto text-xs tabular-nums text-[#5B6778]">
              Menampilkan {filtered.length} butir soal
            </span>
          </div>

          <div className="overflow-hidden rounded-3xl border border-[#E5EBF0] bg-white">
            {loading ? (
              <p className="p-6 text-xs text-[#5B6778]">Memuat soal dalam folder...</p>
            ) : filtered.length === 0 ? (
              <div className="p-10 text-center text-sm text-[#5B6778]">
                {normalizedSearch
                  ? 'Tidak ada soal yang cocok dengan pencarian di folder ini.'
                  : 'Folder ini masih kosong. Tambahkan soal manual, impor PDF, atau gunakan AI Gemini.'}
              </div>
            ) : (
              <div className="divide-y divide-[#EEF2F6]">
                {filtered.map((q) => (
                  <div key={q.id} className="flex items-start justify-between gap-4 p-5 hover:bg-[#F8FAFC]/60">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#5B6778]">
                        <span className="font-semibold text-[#2E7D71]">{QUESTION_TYPE_LABELS[q.question_type]}</span>
                        <span aria-hidden="true">·</span>
                        <span>{DIFFICULTY_LABELS[q.difficulty]}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{q.points} poin</span>
                        <span aria-hidden="true">·</span>
                        <span>{q.source === 'ai_gemini' ? 'AI Gemini' : q.source === 'imported' ? 'Impor PDF' : 'Manual'}</span>
                      </div>
                      {q.topic && <p className="text-[11px] font-semibold text-[#667085]">{q.topic}</p>}
                      <p className="text-sm leading-relaxed text-[#1D2939]">{q.stem}</p>
                      {q.image_url && isSafeMediaUrl(q.image_url) && (
                        <img
                          src={q.image_url}
                          alt={q.image_alt || 'Gambar pendukung soal'}
                          referrerPolicy="no-referrer"
                          className="mt-2 h-28 w-auto rounded-xl border border-[#E5EBF0] bg-[#F8FAFC] object-contain"
                        />
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleDelete(q.id)}
                      className="shrink-0 rounded-lg p-2 text-[#5B6778] hover:bg-[#FFF0ED] hover:text-[#DC4D36]"
                      aria-label="Hapus soal"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Import Question Paper Modal */}
      {importOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#101828]/55 p-2 sm:p-4">
          <div className="flex max-h-[96vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-[#E5EBF0] px-5 py-4 sm:px-6">
              <div>
                <h2 className="text-lg font-bold text-[#1D2939]">Impor Naskah Soal</h2>
                <p className="mt-1 text-xs text-[#667085]">
                  Impor naskah soal dari PDF/Google Drive atau buat draf soal dari materi yang sudah tersimpan di Materi Online.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setImportOpen(false);
                  setImportDrafts([]);
                  setImportFile(null);
                  setImportUrl('');
                  setImportErrorMsg(null);
                  setImportNoticeMsg(null);
                }}
                className="rounded-lg p-1.5 text-[#667085] hover:bg-[#F2F4F7]"
                aria-label="Tutup impor soal"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {importErrorMsg && (
              <div className="mx-5 mt-4 flex items-start gap-2 rounded-xl border border-[#FA6D56]/40 bg-[#FFF0ED] p-3 text-xs text-[#B42318] sm:mx-6">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{importErrorMsg}</span>
              </div>
            )}
            {importNoticeMsg && (
              <div className="mx-5 mt-4 flex items-start gap-2 rounded-xl border border-[#F2D7A5] bg-[#FFF8E8] p-3 text-xs leading-relaxed text-[#8A5700] sm:mx-6">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{importNoticeMsg}</span>
              </div>
            )}
            {importDrafts.length === 0 ? (
              <form onSubmit={handleImportQuestionPaper} className="space-y-5 overflow-y-auto p-5 sm:p-6">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#1D2939]">Sumber soal</label>
                  <div className="grid grid-cols-2 gap-2 rounded-2xl bg-[#F2F4F7] p-1">
                    <button
                      type="button"
                      onClick={() => { setImportSourceMode('paper'); setImportMaterialId(''); }}
                      className={importSourceMode === 'paper'
                        ? 'rounded-xl bg-white px-3 py-2.5 text-xs font-bold text-[#1713C7] shadow-sm'
                        : 'rounded-xl px-3 py-2.5 text-xs font-semibold text-[#667085]'}
                    >
                      <span className="inline-flex items-center justify-center gap-2"><FileUp className="h-4 w-4" /> Naskah Soal</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setImportSourceMode('material'); setImportFile(null); setImportUrl(''); setImportErrorMsg(null); }}
                      className={importSourceMode === 'material'
                        ? 'rounded-xl bg-white px-3 py-2.5 text-xs font-bold text-[#1713C7] shadow-sm'
                        : 'rounded-xl px-3 py-2.5 text-xs font-semibold text-[#667085]'}
                    >
                      <span className="inline-flex items-center justify-center gap-2"><BookOpen className="h-4 w-4" /> Materi Online</span>
                    </button>
                  </div>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#1D2939]">Mata Pelajaran</label>
                  <select
                    value={importSubjectId}
                    onChange={(e) => {
                      setImportSubjectId(e.target.value);
                      setImportMaterialId('');
                    }}
                    required
                    className="w-full rounded-xl border border-[#E5EBF0] bg-white px-3.5 py-3 text-sm"
                  >
                    {subjects.map((subject) => (
                      <option key={subject.id} value={subject.id}>{subject.name}</option>
                    ))}
                  </select>
                </div>

                {importSourceMode === 'paper' ? (
                  <>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#1D2939]">AI untuk membaca dan menyusun soal</label>
                  <select
                    value={importAiProvider}
                    onChange={(e) => setImportAiProvider(e.target.value as 'gemini' | 'cloudflare')}
                    className="w-full rounded-xl border border-[#E5EBF0] bg-white px-3.5 py-3 text-sm"
                  >
                    <option value="gemini">Gemini — PDF dan gambar/diagram</option>
                    <option value="cloudflare">Cloudflare Workers AI — PDF berbasis teks</option>
                  </select>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-[#667085]">
                    {importAiProvider === 'gemini'
                      ? 'Gemini mengenali pilihan ganda, isian, uraian, menjodohkan, benar/salah, dan pilihan ganda kompleks secara otomatis. Tidak perlu memilih jenis soal.'
                      : 'Cloudflare AI juga menentukan jenis soal otomatis dari teks PDF. Untuk scan dan soal bergambar, gunakan Gemini agar pembacaan visual lebih baik.'}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2 rounded-2xl bg-[#F2F4F7] p-1">
                  <button
                    type="button"
                    onClick={() => setImportMode('file')}
                    className={importMode === 'file'
                      ? 'rounded-xl bg-white px-3 py-2.5 text-xs font-bold text-[#1713C7] shadow-sm'
                      : 'rounded-xl px-3 py-2.5 text-xs font-semibold text-[#667085]'}
                  >
                    <span className="inline-flex items-center justify-center gap-2">
                      <FileUp className="h-4 w-4" /> Dari Komputer
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportMode('drive')}
                    className={importMode === 'drive'
                      ? 'rounded-xl bg-white px-3 py-2.5 text-xs font-bold text-[#1713C7] shadow-sm'
                      : 'rounded-xl px-3 py-2.5 text-xs font-semibold text-[#667085]'}
                  >
                    <span className="inline-flex items-center justify-center gap-2">
                      <Link2 className="h-4 w-4" /> Google Drive
                    </span>
                  </button>
                </div>

                {importMode === 'file' ? (
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-[#1D2939]">File soal PDF (maks. 8 MB)</label>
                    <label className="flex min-h-36 cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-[#AEB7C5] bg-[#F8FAFC] p-5 text-center hover:border-[#1713C7]">
                      <CloudUpload className="h-8 w-8 text-[#3430A8]" />
                      <span className="mt-2 text-sm font-semibold text-[#1D2939]">
                        {importFile ? importFile.name : 'Klik untuk memilih PDF naskah soal'}
                      </span>
                      <span className="mt-1 text-[11px] text-[#667085]">
                        {importFile ? (importFile.size / (1024 * 1024)).toFixed(2) + ' MB' : 'PDF berisi teks, pilihan jawaban, dan gambar'}
                      </span>
                      <input
                        type="file"
                        accept="application/pdf,.pdf"
                        className="hidden"
                        onChange={(e) => setImportFile(e.target.files?.[0] || null)}
                      />
                    </label>
                  </div>
                ) : (
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-[#1D2939]">Tautan file Google Drive / Google Docs</label>
                    <input
                      type="url"
                      required
                      value={importUrl}
                      onChange={(e) => setImportUrl(e.target.value)}
                      placeholder="https://drive.google.com/file/d/..."
                      className="w-full rounded-xl border border-[#E5EBF0] px-3.5 py-3 text-sm"
                    />
                    <p className="mt-1.5 text-[11px] leading-relaxed text-[#667085]">
                      File harus dibagikan sebagai <strong>Siapa saja yang memiliki link — Pelihat</strong>. Google Docs akan diubah ke PDF untuk dibaca.
                    </p>
                  </div>
                )}

                <div className="rounded-2xl border border-[#E3E7FF] bg-[#F5F6FF] p-4 text-xs leading-relaxed text-[#44427C]">
                  <p className="font-bold">Yang akan dilakukan CBT</p>
                  <ul className="mt-2 list-disc space-y-1 pl-4">
                    <li>Membaca judul bagian dan instruksi, lalu menentukan jenis setiap soal secara otomatis.</li>
                    <li>Mempertahankan campuran pilihan ganda, isian singkat, uraian, benar/salah, menjodohkan, dan pilihan ganda kompleks dalam satu dokumen.</li>
                    <li>Mencocokkan kunci jawaban dengan nomor dan bagian soal, serta menandai bagian yang perlu diperiksa.</li>
                    <li>Mengambil gambar yang tertanam dalam PDF dan mengaitkannya dengan soal yang tepat bila terdeteksi.</li>
                  </ul>
                </div>

                  </>
                ) : (
                  <>
                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-[#1D2939]">Pilih materi dari menu Materi Online</label>
                      <select
                        value={importMaterialId}
                        onChange={(e) => setImportMaterialId(e.target.value)}
                        required
                        className="w-full rounded-xl border border-[#E5EBF0] bg-white px-3.5 py-3 text-sm"
                      >
                        <option value="">-- Pilih materi --</option>
                        {materials.filter((material) => material.subject_id === importSubjectId).map((material) => (
                          <option key={material.id} value={material.id}>{material.title}</option>
                        ))}
                      </select>
                      {materials.filter((material) => material.subject_id === importSubjectId).length === 0 && (
                        <p className="mt-1.5 text-[11px] text-[#B54708]">Belum ada materi untuk mata pelajaran ini. Tambahkan materi terlebih dahulu di menu Materi Online.</p>
                      )}
                      <p className="mt-1.5 text-[11px] leading-relaxed text-[#667085]">
                        AI akan menggunakan teks dan ringkasan materi yang sudah tersimpan. Materi asli tidak diubah atau dihapus.
                      </p>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="mb-1.5 block text-xs font-semibold text-[#1D2939]">Jumlah soal</label>
                        <input
                          type="number"
                          min={1}
                          max={25}
                          value={importMaterialCount}
                          onChange={(e) => setImportMaterialCount(Math.max(1, Math.min(25, Number(e.target.value) || 1)))}
                          className="w-full rounded-xl border border-[#E5EBF0] px-3.5 py-3 text-sm"
                        />
                      </div>
                      <div>
                        <label className="mb-1.5 block text-xs font-semibold text-[#1D2939]">Tingkat kesulitan</label>
                        <select
                          value={importMaterialDifficulty}
                          onChange={(e) => setImportMaterialDifficulty(e.target.value as DifficultyLevel)}
                          className="w-full rounded-xl border border-[#E5EBF0] bg-white px-3.5 py-3 text-sm"
                        >
                          <option value="mudah">Mudah</option>
                          <option value="sedang">Sedang</option>
                          <option value="sulit">Sulit</option>
                        </select>
                      </div>
                    </div>
                    <div className="rounded-2xl border border-[#E3E7FF] bg-[#F5F6FF] p-4 text-xs leading-relaxed text-[#44427C]">
                      <p className="font-bold">Yang akan dilakukan AI</p>
                      <ul className="mt-2 list-disc space-y-1 pl-4">
                        <li>Membaca materi sesuai mata pelajaran yang dipilih.</li>
                        <li>Membuat soal berdasarkan isi materi, bukan mengambil soal yang sudah ada.</li>
                        <li>Menentukan jenis soal secara otomatis: pilihan ganda, isian, uraian, benar/salah, menjodohkan, atau pilihan ganda kompleks sesuai isi materi.</li>
                        <li>Menyiapkan kunci jawaban dan rubrik uraian, lalu menampilkan pratinjau sebelum disimpan.</li>
                      </ul>
                    </div>
                  </>
                )}
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={importBusy || !importSubjectId || (importSourceMode === 'material'
                      ? !importMaterialId
                      : (importMode === 'file' ? !importFile : !importUrl.trim()))}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#1713C7] px-5 py-3 text-sm font-semibold text-white hover:bg-[#2823D6] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Sparkles className="h-4 w-4" />
                    {importBusy
                      ? (importSourceMode === 'material'
                        ? 'Gemini sedang membuat soal dari materi...'
                        : (importAiProvider === 'gemini' ? 'Gemini sedang membaca dan mengenali jenis soal...' : 'Cloudflare AI sedang menyusun soal...'))
                      : (importSourceMode === 'material' ? 'Buat Soal dari Materi Online' : 'Baca dan Kenali Soal Otomatis')}
                  </button>
                </div>
              </form>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5EBF0] bg-[#F8FAFC] px-5 py-3 sm:px-6">
                  <div>
                    <p className="text-sm font-bold text-[#1D2939]">{importDrafts.length} draf soal terdeteksi otomatis</p>
                    <p className="mt-0.5 text-[11px] text-[#667085]">
                      {ALL_TYPES.filter((type) => importDrafts.some((draft) => draft.question_type === type))
                        .map((type) => QUESTION_TYPE_LABELS[type] + ': ' + importDrafts.filter((draft) => draft.question_type === type).length)
                        .join(' · ')}
                    </p>
                    <p className="mt-1 text-[11px] text-[#667085]">
                      Periksa teks, gambar, pilihan dan kunci sebelum menyimpan. Jenis soal sudah ditentukan otomatis oleh AI.
                    </p>
                  </div>
                  <span className="rounded-full bg-[#E8E9FF] px-3 py-1.5 text-[11px] font-bold text-[#3430A8]">
                    {importDrafts.filter((draft) => draft.included).length} dipilih
                  </span>
                </div>

                <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 sm:p-6">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-[#1D2939]">Simpan ke mata pelajaran</label>
                    <select
                      value={importSubjectId}
                      onChange={(e) => {
                        setImportSubjectId(e.target.value);
                        if (importMaterialId && materials.find((material) => material.id === importMaterialId)?.subject_id !== e.target.value) {
                          setImportMaterialId('');
                        }
                      }}
                      className="w-full rounded-xl border border-[#E5EBF0] bg-white px-3 py-2.5 text-xs"
                    >
                      {subjects.map((subject) => (
                        <option key={subject.id} value={subject.id}>{subject.name}</option>
                      ))}
                    </select>
                  </div>

                  {importDrafts.map((draft, index) => (
                    <div
                      key={index}
                      className={draft.included
                        ? 'space-y-3 rounded-2xl border border-[#DDE2EA] bg-white p-4'
                        : 'space-y-3 rounded-2xl border border-[#E5EBF0] bg-[#F8FAFC] p-4 opacity-60'}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-2 text-xs font-bold text-[#1D2939]">
                          <input
                            type="checkbox"
                            checked={draft.included}
                            onChange={(e) => updateImportedDraft(index, { included: e.target.checked })}
                            className="rounded border-[#CBD5E1] text-[#1713C7]"
                          />
                          Soal {index + 1}
                          {draft.source_page ? <span className="font-normal text-[#667085]">· halaman {draft.source_page}</span> : null}
                        </label>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-full bg-[#F0F1FF] px-2 py-1 text-[10px] font-semibold text-[#3430A8]">
                            {QUESTION_TYPE_LABELS[draft.question_type]}
                          </span>
                          {draft.needs_review && (
                            <span className="rounded-full bg-[#FFF4E5] px-2 py-1 text-[10px] font-semibold text-[#9A5B00]">
                              Perlu diperiksa
                            </span>
                          )}
                        </div>
                      </div>

                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-[#475467]">Teks soal</label>
                        <textarea
                          rows={3}
                          value={draft.stem}
                          onChange={(e) => updateImportedDraft(index, { stem: e.target.value })}
                          className="w-full rounded-xl border border-[#E5EBF0] px-3 py-2.5 text-xs leading-relaxed text-[#1D2939]"
                        />
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <div>
                          <label className="mb-1 block text-[11px] font-semibold text-[#475467]">Jenis soal (otomatis)</label>
                          <div className="flex min-h-[34px] items-center rounded-xl border border-[#DDE2EA] bg-[#F8FAFC] px-2.5 py-2 text-xs font-semibold text-[#3430A8]">
                            {QUESTION_TYPE_LABELS[draft.question_type]}
                          </div>
                          <p className="mt-1 text-[10px] text-[#667085]">Dikenali dari isi dan petunjuk naskah.</p>
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-semibold text-[#475467]">Kesulitan</label>
                          <select
                            value={draft.difficulty}
                            onChange={(e) => updateImportedDraft(index, { difficulty: e.target.value as DifficultyLevel })}
                            className="w-full rounded-xl border border-[#E5EBF0] bg-white px-2.5 py-2 text-xs"
                          >
                            <option value="mudah">Mudah</option>
                            <option value="sedang">Sedang</option>
                            <option value="sulit">Sulit</option>
                          </select>
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-semibold text-[#475467]">Bobot poin</label>
                          <input
                            type="number"
                            min={1}
                            max={100}
                            value={draft.points}
                            onChange={(e) => updateImportedDraft(index, { points: Math.max(1, Math.min(100, Number(e.target.value) || 1)) })}
                            className="w-full rounded-xl border border-[#E5EBF0] px-2.5 py-2 text-xs"
                          />
                        </div>
                      </div>

                      {Array.isArray(draft.options_json) && draft.options_json.length > 0 && (
                        <div className="space-y-2">
                          <p className="text-[11px] font-bold text-[#475467]">Pilihan jawaban (dapat diedit)</p>
                          {draft.options_json.map((option, optionIndex) => (
                            <div key={option.id + optionIndex} className="flex items-center gap-2">
                              <span className="w-6 shrink-0 text-center text-xs font-bold text-[#475467]">{option.id}</span>
                              <input
                                type="text"
                                value={option.text}
                                onChange={(e) => updateImportedOption(index, optionIndex, e.target.value)}
                                className="min-w-0 flex-1 rounded-lg border border-[#E5EBF0] px-3 py-2 text-xs"
                              />
                            </div>
                          ))}
                        </div>
                      )}

                      {draft.question_type === 'menjodohkan' &&
                        draft.options_json &&
                        !Array.isArray(draft.options_json) && (
                          <div className="space-y-3">
                            <p className="text-[11px] font-bold text-[#475467]">Pasangan kolom kiri dan kanan</p>
                            {((draft.options_json as MatchingOptions).left || []).map((leftItem, leftIndex) => (
                              <div key={leftItem.id} className="grid grid-cols-1 gap-2 rounded-xl bg-[#F8FAFC] p-3 sm:grid-cols-2">
                                <div>
                                  <label className="mb-1 block text-[10px] font-semibold text-[#667085]">
                                    Pernyataan {leftItem.id}
                                  </label>
                                  <input
                                    type="text"
                                    value={leftItem.text}
                                    onChange={(e) => updateImportedMatchingItem(index, 'left', leftIndex, e.target.value)}
                                    className="w-full rounded-lg border border-[#E5EBF0] px-3 py-2 text-xs"
                                  />
                                </div>
                                <div>
                                  <label className="mb-1 block text-[10px] font-semibold text-[#667085]">Pasangkan dengan</label>
                                  <div className="flex gap-2">
                                    <select
                                      value={draft.answer_key_json.pairs?.[leftItem.id] || ''}
                                      onChange={(e) => updateImportedMatchingPair(index, leftItem.id, e.target.value)}
                                      className="w-20 shrink-0 rounded-lg border border-[#E5EBF0] bg-white px-2 py-2 text-xs"
                                    >
                                      <option value="">--</option>
                                      {((draft.options_json as MatchingOptions).right || []).map((right) => (
                                        <option key={right.id} value={right.id}>{right.id}</option>
                                      ))}
                                    </select>
                                    <input
                                      type="text"
                                      value={(draft.options_json as MatchingOptions).right.find((right) => right.id === draft.answer_key_json.pairs?.[leftItem.id])?.text || ''}
                                      onChange={(e) => {
                                        const rightIndex = (draft.options_json as MatchingOptions).right.findIndex((right) => right.id === draft.answer_key_json.pairs?.[leftItem.id]);
                                        if (rightIndex >= 0) updateImportedMatchingItem(index, 'right', rightIndex, e.target.value);
                                      }}
                                      placeholder="Teks pasangan kanan"
                                      className="min-w-0 flex-1 rounded-lg border border-[#E5EBF0] px-3 py-2 text-xs"
                                    />
                                  </div>
                                </div>
                              </div>
                            ))}
                            <p className="text-[10px] text-[#667085]">Pastikan seluruh pasangan telah dipilih dan benar sebelum disimpan.</p>
                          </div>
                        )}

                      {draft.question_type === 'pg' && (
                        <div>
                          <label className="mb-1 block text-[11px] font-semibold text-[#475467]">Kunci jawaban</label>
                          <select
                            value={String(draft.answer_key_json.correct || 'A')}
                            onChange={(e) => updateImportedDraft(index, { answer_key_json: { ...draft.answer_key_json, correct: e.target.value } })}
                            className="w-full rounded-lg border border-[#E5EBF0] bg-white px-3 py-2 text-xs"
                          >
                            {(Array.isArray(draft.options_json) ? draft.options_json : [{ id: 'A' }, { id: 'B' }, { id: 'C' }, { id: 'D' }]).map((option) => (
                              <option key={option.id} value={option.id}>{option.id}</option>
                            ))}
                          </select>
                        </div>
                      )}

                      {draft.question_type === 'pg_kompleks' && (
                        <div>
                          <label className="mb-1 block text-[11px] font-semibold text-[#475467]">Kunci jawaban (pisahkan dengan koma)</label>
                          <input
                            type="text"
                            value={Array.isArray(draft.answer_key_json.correct) ? draft.answer_key_json.correct.join(', ') : String(draft.answer_key_json.correct || '')}
                            onChange={(e) => updateImportedDraft(index, { answer_key_json: { ...draft.answer_key_json, correct: e.target.value.split(',').map((item) => item.trim().toUpperCase()).filter(Boolean) } })}
                            className="w-full rounded-lg border border-[#E5EBF0] px-3 py-2 text-xs"
                          />
                        </div>
                      )}

                      {draft.question_type === 'benar_salah' && (
                        <div>
                          <label className="mb-1 block text-[11px] font-semibold text-[#475467]">Kunci jawaban</label>
                          <select
                            value={String(draft.answer_key_json.correct || 'B')}
                            onChange={(e) => updateImportedDraft(index, { answer_key_json: { ...draft.answer_key_json, correct: e.target.value } })}
                            className="w-full rounded-lg border border-[#E5EBF0] bg-white px-3 py-2 text-xs"
                          >
                            <option value="B">Benar</option>
                            <option value="S">Salah</option>
                          </select>
                        </div>
                      )}

                      {draft.question_type === 'isian_singkat' && (
                        <div>
                          <label className="mb-1 block text-[11px] font-semibold text-[#475467]">Variasi jawaban benar (pisahkan dengan koma)</label>
                          <input
                            type="text"
                            value={(draft.answer_key_json.accepted || []).join(', ')}
                            onChange={(e) => updateImportedDraft(index, { answer_key_json: { ...draft.answer_key_json, accepted: e.target.value.split(',').map((item) => item.trim()).filter(Boolean) } })}
                            className="w-full rounded-lg border border-[#E5EBF0] px-3 py-2 text-xs"
                          />
                        </div>
                      )}

                      {draft.question_type === 'uraian' && (
                        <div className="space-y-2">
                          <div>
                            <label className="mb-1 block text-[11px] font-semibold text-[#475467]">Kata kunci jawaban (pisahkan dengan koma)</label>
                            <input
                              type="text"
                              value={(draft.answer_key_json.keywords || []).join(', ')}
                              onChange={(e) => updateImportedDraft(index, { answer_key_json: { ...draft.answer_key_json, keywords: e.target.value.split(',').map((item) => item.trim()).filter(Boolean) } })}
                              className="w-full rounded-lg border border-[#E5EBF0] px-3 py-2 text-xs"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] font-semibold text-[#475467]">Rubrik penilaian</label>
                            <textarea
                              rows={2}
                              value={draft.rubric || ''}
                              onChange={(e) => updateImportedDraft(index, { rubric: e.target.value })}
                              className="w-full rounded-lg border border-[#E5EBF0] px-3 py-2 text-xs"
                            />
                          </div>
                        </div>
                      )}

                      {draft.image_url && isSafeMediaUrl(draft.image_url) ? (
                        <div className="rounded-xl bg-[#F8FAFC] p-3">
                          <p className="mb-2 text-[11px] font-semibold text-[#475467]">Gambar pendukung yang diambil dari PDF</p>
                          <img
                            src={draft.image_url}
                            alt={draft.image_alt || 'Gambar pendukung soal'}
                            referrerPolicy="no-referrer"
                            className="max-h-48 w-auto rounded-lg border border-[#E5EBF0] object-contain"
                          />
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-[#D0D5DD] bg-[#F8FAFC] p-3">
                          <p className="text-[11px] text-[#667085]">
                            {draft.has_illustration
                              ? 'Ilustrasi terdeteksi tetapi belum dapat dipisahkan otomatis. Bapak dapat menambahkan gambarnya.'
                              : 'Tidak ada gambar terpisah untuk soal ini.'}
                          </p>
                          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-[11px] font-semibold text-[#3430A8] shadow-sm">
                            <ImagePlus className="h-3.5 w-3.5" />
                            Tambah gambar
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              className="hidden"
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) void handleImportDraftImage(index, file);
                                e.currentTarget.value = '';
                              }}
                            />
                          </label>
                        </div>
                      )}

                      {draft.explanation && (
                        <p className="rounded-xl bg-[#F8FAFC] p-3 text-[11px] leading-relaxed text-[#667085]">
                          <strong>Pembahasan:</strong> {draft.explanation}
                        </p>
                      )}
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5EBF0] px-5 py-4 sm:px-6">
                  <button
                    type="button"
                    onClick={() => {
                      setImportDrafts([]);
                      setImportFile(null);
                      setImportUrl('');
                      setImportErrorMsg(null);
                      setImportNoticeMsg(null);
                    }}
                    className="rounded-xl border border-[#E5EBF0] px-4 py-2.5 text-xs font-semibold text-[#475467] hover:bg-[#F8FAFC]"
                  >
                    Impor ulang
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveImportedQuestions()}
                    disabled={importSaving || importDrafts.every((draft) => !draft.included)}
                    className="rounded-xl bg-[#1713C7] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#2823D6] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {importSaving ? 'Menyimpan soal...' : 'Simpan soal terpilih ke Bank Soal'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Manual Question Modal */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1D2939]/45 p-4 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-3xl bg-white p-6 sm:p-7 shadow-2xl max-h-[92vh] overflow-y-auto cbt-scroll">
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-lg font-bold text-[#1D2939]">Tambah Soal Manual</h2>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="p-1.5 rounded-lg text-[#5B6778] hover:bg-[#F2F5F7] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveManual} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Jenis Soal</label>
                  <select
                    value={qType}
                    onChange={(e) => {
                      const next = e.target.value as QuestionType;
                      setQType(next);
                      setPoints(next === 'uraian' ? 20 : 10);
                    }}
                    className="w-full rounded-xl border border-[#E5EBF0] bg-white px-3 py-2 text-xs"
                  >
                    {ALL_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {QUESTION_TYPE_LABELS[t]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Mata Pelajaran</label>
                  <select
                    value={subjectId}
                    onChange={(e) => setSubjectId(e.target.value)}
                    required
                    className="w-full rounded-xl border border-[#E5EBF0] bg-white px-3 py-2 text-xs"
                  >
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Kesulitan & Bobot</label>
                  <div className="flex gap-2">
                    <select
                      value={difficulty}
                      onChange={(e) => setDifficulty(e.target.value as DifficultyLevel)}
                      className="flex-1 rounded-xl border border-[#E5EBF0] bg-white px-2.5 py-2 text-xs"
                    >
                      <option value="mudah">Mudah</option>
                      <option value="sedang">Sedang</option>
                      <option value="sulit">Sulit</option>
                    </select>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={points}
                      onChange={(e) => setPoints(Number(e.target.value))}
                      className="w-16 rounded-xl border border-[#E5EBF0] px-2 py-2 text-xs font-mono tabular-nums"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Topik / KD</label>
                  <input
                    type="text"
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    placeholder="Contoh: Pecahan Desimal"
                    className="w-full rounded-xl border border-[#E5EBF0] px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Materi Online (opsional)</label>
                  <select
                    value={materialId}
                    onChange={(e) => setMaterialId(e.target.value)}
                    className="w-full rounded-xl border border-[#E5EBF0] bg-white px-3 py-2 text-xs"
                  >
                    <option value="">Tanpa materi</option>
                    {materials.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Pertanyaan / Stimulus</label>
                <textarea
                  required
                  rows={3}
                  value={stem}
                  onChange={(e) => setStem(e.target.value)}
                  placeholder="Tuliskan butir soal dengan bahasa jelas untuk siswa Kelas 6 SD..."
                  className="w-full rounded-xl border border-[#E5EBF0] px-3.5 py-2.5 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4FB3A2]"
                />
              </div>

              {/* Gambar soal */}
              <div className="rounded-2xl bg-[#F8FAFC] p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#1D2939]">Gambar Pendukung (Opsional)</span>
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2E7D71] cursor-pointer hover:underline">
                    <ImagePlus className="h-3.5 w-3.5" />
                    <span>{uploadingImg ? 'Mengunggah...' : 'Upload ke Supabase'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleImageUpload(f);
                      }}
                    />
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="url"
                    value={imageUrl}
                    onChange={(e) => setImageUrl(e.target.value)}
                    placeholder="https://... (atau unggah file)"
                    className="rounded-xl border border-[#E5EBF0] bg-white px-3 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    value={imageAlt}
                    onChange={(e) => setImageAlt(e.target.value)}
                    placeholder="Deskripsi singkat gambar"
                    className="rounded-xl border border-[#E5EBF0] bg-white px-3 py-1.5 text-xs"
                  />
                </div>
              </div>

              {/* Dynamic answer options based on question type */}
              {(qType === 'pg' || qType === 'pg_kompleks') && (
                <div className="space-y-2">
                  <label className="block text-xs font-semibold">
                    Pilihan Jawaban & Kunci ({qType === 'pg' ? 'pilih 1' : 'centang semua yang benar'})
                  </label>
                  {choices.map((c, idx) => (
                    <div key={c.id} className="flex items-center gap-2">
                      {qType === 'pg' ? (
                        <input
                          type="radio"
                          name="pg-correct"
                          checked={pgCorrect === c.id}
                          onChange={() => setPgCorrect(c.id)}
                        />
                      ) : (
                        <input
                          type="checkbox"
                          checked={pgComplexCorrect.includes(c.id)}
                          onChange={(e) => {
                            setPgComplexCorrect((prev) =>
                              e.target.checked ? [...prev, c.id] : prev.filter((x) => x !== c.id),
                            );
                          }}
                        />
                      )}
                      <span className="w-6 text-xs font-bold text-[#1D2939]">{c.id}.</span>
                      <input
                        type="text"
                        required
                        value={c.text}
                        onChange={(e) => {
                          const next = [...choices];
                          next[idx] = { ...c, text: e.target.value };
                          setChoices(next);
                        }}
                        placeholder={`Opsi ${c.id}`}
                        className="flex-1 rounded-xl border border-[#E5EBF0] px-3 py-1.5 text-xs"
                      />
                    </div>
                  ))}
                </div>
              )}

              {qType === 'benar_salah' && (
                <div className="flex items-center gap-4 text-xs">
                  <span className="font-semibold">Kunci Jawaban:</span>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="radio" checked={bsCorrect === 'B'} onChange={() => setBsCorrect('B')} />
                    <span>Benar</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="radio" checked={bsCorrect === 'S'} onChange={() => setBsCorrect('S')} />
                    <span>Salah</span>
                  </label>
                </div>
              )}

              {qType === 'menjodohkan' && (
                <div className="space-y-2">
                  <label className="block text-xs font-semibold">Pasangan Kolom Kiri & Kanan</label>
                  {matchLeft.map((lItem, idx) => (
                    <div key={lItem.id} className="grid grid-cols-12 gap-2 items-center">
                      <input
                        type="text"
                        required
                        value={lItem.text}
                        onChange={(e) => {
                          const next = [...matchLeft];
                          next[idx] = { ...lItem, text: e.target.value };
                          setMatchLeft(next);
                        }}
                        placeholder={`Pernyataan ${idx + 1}`}
                        className="col-span-5 rounded-xl border border-[#E5EBF0] px-2.5 py-1.5 text-xs"
                      />
                      <select
                        value={matchPairs[lItem.id] || 'R1'}
                        onChange={(e) => setMatchPairs((prev) => ({ ...prev, [lItem.id]: e.target.value }))}
                        className="col-span-2 rounded-xl border border-[#E5EBF0] bg-white px-2 py-1.5 text-xs font-mono"
                      >
                        {matchRight.map((r) => (
                          <option key={r.id} value={r.id}>
                            → {r.id}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        required
                        value={matchRight[idx].text}
                        onChange={(e) => {
                          const next = [...matchRight];
                          next[idx] = { ...next[idx], text: e.target.value };
                          setMatchRight(next);
                        }}
                        placeholder={`Jawaban ${matchRight[idx].id}`}
                        className="col-span-5 rounded-xl border border-[#E5EBF0] px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  ))}
                </div>
              )}

              {qType === 'isian_singkat' && (
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    Variasi Jawaban Benar (pisahkan dengan koma)
                  </label>
                  <input
                    type="text"
                    required
                    value={acceptedShort}
                    onChange={(e) => setAcceptedShort(e.target.value)}
                    placeholder="Contoh: Soekarno, Ir. Soekarno, Bung Karno"
                    className="w-full rounded-xl border border-[#E5EBF0] px-3 py-2 text-xs"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold mb-1">
                  {qType === 'uraian' ? 'Rubrik / Kata Kunci Penilaian Guru' : 'Pembahasan (Opsional)'}
                </label>
                <textarea
                  rows={2}
                  value={qType === 'uraian' ? rubric : explanation}
                  onChange={(e) => (qType === 'uraian' ? setRubric(e.target.value) : setExplanation(e.target.value))}
                  placeholder={qType === 'uraian' ? 'Kata kunci utama yang harus muncul dalam jawaban siswa...' : 'Penjelasan singkat jawaban benar...'}
                  className="w-full rounded-xl border border-[#E5EBF0] px-3 py-2 text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="rounded-xl border border-[#E5EBF0] px-4 py-2 text-xs font-semibold text-[#5B6778] cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-[#FA6D56] px-5 py-2 text-xs font-semibold text-white hover:bg-[#E5553E] disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Menyimpan...' : 'Simpan Soal'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* AI Gemini Generator Modal */}
      {aiOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1D2939]/45 p-4 overflow-y-auto">
          <div className="w-full max-w-3xl rounded-3xl bg-white p-6 sm:p-7 shadow-2xl max-h-[92vh] overflow-y-auto cbt-scroll space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-[#1D2939]">Generator Soal AI Gemini</h2>
                <p className="text-xs text-[#5B6778]">
                  Berjalan aman melalui server backend (/api/generate-questions) dan meninjau soal sebelum disimpan ke Supabase.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAiOpen(false)}
                className="p-1.5 rounded-lg text-[#5B6778] hover:bg-[#F2F5F7] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Mata Pelajaran</label>
                <select
                  value={aiSubjectId}
                  onChange={(e) => setAiSubjectId(e.target.value)}
                  className="w-full rounded-xl border border-[#E5EBF0] bg-white px-3 py-2 text-xs"
                >
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Materi Online Sumber (opsional)</label>
                <select
                  value={aiMaterialId}
                  onChange={(e) => setAiMaterialId(e.target.value)}
                  className="w-full rounded-xl border border-[#E5EBF0] bg-white px-3 py-2 text-xs"
                >
                  <option value="">Kurikulum Merdeka Umum</option>
                  {materials.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold mb-1">Topik / Materi</label>
                <input
                  type="text"
                  value={aiTopic}
                  onChange={(e) => setAiTopic(e.target.value)}
                  placeholder="Contoh: Rantai makanan dan keseimbangan ekosistem"
                  className="w-full rounded-xl border border-[#E5EBF0] px-3 py-2 text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold mb-1">Jumlah</label>
                  <input
                    type="number"
                    min={1}
                    max={25}
                    value={aiCount}
                    onChange={(e) => setAiCount(Number(e.target.value))}
                    className="w-full rounded-xl border border-[#E5EBF0] px-3 py-2 text-xs font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Level</label>
                  <select
                    value={aiDifficulty}
                    onChange={(e) => setAiDifficulty(e.target.value as DifficultyLevel)}
                    className="w-full rounded-xl border border-[#E5EBF0] bg-white px-2 py-2 text-xs"
                  >
                    <option value="mudah">Mudah</option>
                    <option value="sedang">Sedang</option>
                    <option value="sulit">Sulit</option>
                  </select>
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-2">Jenis Soal yang Diminta</label>
              <div className="flex flex-wrap gap-2">
                {ALL_TYPES.map((t) => {
                  const active = aiTypes.includes(t);
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() =>
                        setAiTypes((prev) =>
                          prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t],
                        )
                      }
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                        active ? 'bg-[#4FB3A2] text-white' : 'bg-[#F2F5F7] text-[#475467]'
                      }`}
                    >
                      {QUESTION_TYPE_LABELS[t]}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleGenerateAi()}
              disabled={aiGenerating}
              className="rounded-xl bg-[#4FB3A2] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#3B9687] disabled:opacity-50 cursor-pointer"
            >
              {aiGenerating ? 'Menyusun soal dengan Gemini...' : 'Hasilkan Draft Soal'}
            </button>

            {aiDrafts.length > 0 && (
              <div className="space-y-3 border-t border-[#E5EBF0] pt-4">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-[#1D2939]">
                    Pratinjau {aiDrafts.length} Butir Soal AI
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleSaveAiDrafts()}
                    disabled={aiSavingAll}
                    className="rounded-xl bg-[#FA6D56] px-4 py-2 text-xs font-semibold text-white hover:bg-[#E5553E] disabled:opacity-50 cursor-pointer"
                  >
                    {aiSavingAll ? 'Menyimpan...' : 'Simpan Semua ke Bank Soal'}
                  </button>
                </div>

                <div className="space-y-2.5 max-h-64 overflow-y-auto cbt-scroll">
                  {aiDrafts.map((d, i) => (
                    <div key={i} className="rounded-2xl bg-[#F8FAFC] p-3.5 text-xs space-y-1">
                      <p className="font-semibold text-[#2E7D71]">
                        {i + 1}. {QUESTION_TYPE_LABELS[d.question_type]} · {d.points} poin
                      </p>
                      <p className="text-[#1D2939]">{d.stem}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
