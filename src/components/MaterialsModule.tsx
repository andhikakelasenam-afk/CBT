import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, FileText, Trash2, Upload } from 'lucide-react';
import type { ClassItem, MaterialItem, Profile, SubjectItem } from '../types/cbt';
import { extractPdfViaServer } from '../lib/api';
import { STORAGE_BUCKET, supabase } from '../lib/supabase';
import { fileToBase64, formatDateTimeId, formatFileSize } from '../lib/utils';

interface MaterialsModuleProps {
  profile: Profile;
}

export function MaterialsModule({ profile }: MaterialsModuleProps) {
  const [materials, setMaterials] = useState<MaterialItem[]>([]);
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [classId, setClassId] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [generateSummary, setGenerateSummary] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [activeMaterial, setActiveMaterial] = useState<MaterialItem | null>(null);

  const loadData = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [mRes, sRes, cRes] = await Promise.all([
        supabase
          .from('materials')
          .select('*, subject:subjects(name, code)')
          .order('created_at', { ascending: false }),
        supabase.from('subjects').select('*').order('name'),
        supabase.from('classes').select('*').order('name'),
      ]);
      if (mRes.error) throw mRes.error;
      if (sRes.error) throw sRes.error;
      if (cRes.error) throw cRes.error;

      const subjList = (sRes.data || []) as SubjectItem[];
      setMaterials((mRes.data || []) as MaterialItem[]);
      setSubjects(subjList);
      setClasses((cRes.data || []) as ClassItem[]);
      if (!subjectId && subjList.length > 0) setSubjectId(subjList[0].id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat materi PDF dari Supabase.');
    } finally {
      setLoading(false);
    }
  }, [subjectId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleUploadAndExtract = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !selectedFile || !subjectId) return;
    if (selectedFile.type !== 'application/pdf') {
      setErrorMsg('Hanya file dokumen PDF (.pdf) yang diperbolehkan.');
      return;
    }
    if (selectedFile.size > 8 * 1024 * 1024) {
      setErrorMsg('Ukuran maksimal file PDF adalah 8 MB.');
      return;
    }

    setUploading(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const subjName = subjects.find((s) => s.id === subjectId)?.name || '';
      const base64Data = await fileToBase64(selectedFile);

      // 1. Ekstraksi teks & ringkasan via backend server
      const extracted = await extractPdfViaServer({
        fileName: selectedFile.name,
        base64Data,
        generateSummary,
        subjectName: subjName,
      });

      // 2. Upload file PDF asli ke Supabase Storage bucket private cbt-assets
      const safeName = selectedFile.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const storagePath = `materials/${profile.id}/${Date.now()}_${safeName}`;
      const { error: storageErr } = await supabase.storage
        .from(STORAGE_BUCKET)
        .upload(storagePath, selectedFile, {
          contentType: 'application/pdf',
          upsert: false,
        });

      if (storageErr) {
        throw new Error(`Upload ke Supabase Storage gagal: ${storageErr.message}`);
      }

      // 3. Simpan metadata + teks hasil ekstraksi ke tabel public.materials
      const { error: dbErr } = await supabase.from('materials').insert({
        title: title.trim() || selectedFile.name.replace(/\.pdf$/i, ''),
        subject_id: subjectId,
        class_id: classId || null,
        file_name: selectedFile.name,
        storage_path: storagePath,
        file_size_bytes: selectedFile.size,
        mime_type: 'application/pdf',
        page_count: extracted.pageCount,
        extracted_text: extracted.extractedText,
        summary: extracted.summary,
        uploaded_by: profile.id,
      });

      if (dbErr) throw dbErr;

      setTitle('');
      setSelectedFile(null);
      setSuccessMsg(
        extracted.warning
          ? `PDF tersimpan dan teks diekstrak (${extracted.pageCount} hal). Catatan: ${extracted.warning}`
          : `PDF berhasil diunggah dan diekstrak (${extracted.pageCount} halaman).`,
      );
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengunggah atau mengekstrak PDF.');
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (item: MaterialItem) => {
    if (!supabase) return;
    setErrorMsg(null);
    try {
      await supabase.storage.from(STORAGE_BUCKET).remove([item.storage_path]);
      const { error } = await supabase.from('materials').delete().eq('id', item.id);
      if (error) throw error;
      if (activeMaterial?.id === item.id) setActiveMaterial(null);
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus materi.');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-[#1D2939]">Materi Ajar & Ekstraksi PDF</h1>
        <p className="mt-1 text-sm text-[#5B6778]">
          Unggah modul PDF ke Supabase Storage, ekstrak isi teks otomatis di server, dan gunakan sebagai sumber pembuatan soal AI Gemini.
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
          onSubmit={handleUploadAndExtract}
          className="lg:col-span-5 rounded-3xl bg-white border border-[#E5EBF0] p-6 space-y-4"
        >
          <h2 className="text-base font-bold text-[#1D2939]">Unggah Materi PDF Baru</h2>

          <div>
            <label className="block text-xs font-semibold text-[#1D2939] mb-1.5">Judul Materi</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Contoh: Sistem Tata Surya Kelas 6"
              className="w-full rounded-xl border border-[#E5EBF0] px-3.5 py-2.5 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4FB3A2]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#1D2939] mb-1.5">Mata Pelajaran</label>
              <select
                value={subjectId}
                onChange={(e) => setSubjectId(e.target.value)}
                required
                className="w-full rounded-xl border border-[#E5EBF0] bg-white px-3 py-2.5 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4FB3A2]"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1D2939] mb-1.5">Kelas</label>
              <select
                value={classId}
                onChange={(e) => setClassId(e.target.value)}
                className="w-full rounded-xl border border-[#E5EBF0] bg-white px-3 py-2.5 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4FB3A2]"
              >
                <option value="">Semua Kelas 6</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#1D2939] mb-1.5">File PDF (maks. 8 MB)</label>
            <label className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-4 py-6 text-center cursor-pointer hover:border-[#4FB3A2]">
              <Upload className="h-5 w-5 text-[#2E7D71]" />
              <span className="mt-2 text-xs font-semibold text-[#1D2939]">
                {selectedFile ? selectedFile.name : 'Pilih dokumen PDF dari perangkat'}
              </span>
              {selectedFile && (
                <span className="mt-0.5 text-[11px] text-[#5B6778]">
                  {formatFileSize(selectedFile.size)}
                </span>
              )}
              <input
                type="file"
                accept="application/pdf"
                className="hidden"
                onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
              />
            </label>
          </div>

          <label className="flex items-center gap-2 text-xs text-[#475467] cursor-pointer">
            <input
              type="checkbox"
              checked={generateSummary}
              onChange={(e) => setGenerateSummary(e.target.checked)}
              className="rounded border-[#CBD5E1] text-[#4FB3A2]"
            />
            <span>Buat ringkasan otomatis dengan AI Gemini (bila aktif)</span>
          </label>

          <button
            type="submit"
            disabled={uploading || !selectedFile || !subjectId}
            className="w-full rounded-xl bg-[#FA6D56] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#E5553E] disabled:opacity-50 cursor-pointer"
          >
            {uploading ? 'Mengunggah & mengekstrak PDF...' : 'Unggah & Ekstrak Materi'}
          </button>
        </form>

        <div className="lg:col-span-7 space-y-4">
          <div className="rounded-3xl bg-white border border-[#E5EBF0] p-6">
            <h2 className="text-base font-bold text-[#1D2939]">Daftar Materi Tersimpan</h2>

            {loading ? (
              <p className="mt-4 text-xs text-[#5B6778]">Memuat data materi...</p>
            ) : materials.length === 0 ? (
              <div className="mt-4 rounded-2xl bg-[#F8FAFC] p-6 text-center text-xs text-[#5B6778]">
                Belum ada materi PDF tersimpan di Supabase.
              </div>
            ) : (
              <div className="mt-4 divide-y divide-[#EEF2F6]">
                {materials.map((m) => (
                  <div key={m.id} className="py-3.5 flex items-start justify-between gap-4">
                    <button
                      type="button"
                      onClick={() => setActiveMaterial(m)}
                      className="text-left flex items-start gap-3 min-w-0 cursor-pointer"
                    >
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EAF6F4] text-[#2E7D71]">
                        <FileText className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#1D2939] truncate">{m.title}</p>
                        <p className="mt-0.5 text-xs text-[#5B6778] tabular-nums">
                          {m.subject?.name || 'Umum'} · {m.page_count} hal · {formatFileSize(m.file_size_bytes)} ·{' '}
                          {formatDateTimeId(m.created_at)}
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleDelete(m)}
                      className="rounded-lg p-2 text-[#5B6778] hover:bg-[#FFF0ED] hover:text-[#DC4D36] shrink-0 cursor-pointer"
                      aria-label={`Hapus ${m.title}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {activeMaterial && (
            <div className="rounded-3xl bg-white border border-[#E5EBF0] p-6 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <h3 className="text-sm font-bold text-[#1D2939]">Pratinjau Hasil Ekstraksi: {activeMaterial.title}</h3>
                <button
                  type="button"
                  onClick={() => setActiveMaterial(null)}
                  className="text-xs font-medium text-[#5B6778] hover:text-[#1D2939] cursor-pointer"
                >
                  Tutup
                </button>
              </div>
              {activeMaterial.summary && (
                <div className="rounded-2xl bg-[#EAF6F4] p-4 text-xs text-[#1E5C53] whitespace-pre-line leading-relaxed">
                  <p className="font-semibold mb-1">Ringkasan AI Gemini:</p>
                  {activeMaterial.summary}
                </div>
              )}
              <div className="rounded-2xl bg-[#F8FAFC] p-4 text-xs text-[#334155] max-h-64 overflow-y-auto cbt-scroll whitespace-pre-wrap leading-relaxed">
                {activeMaterial.extracted_text || 'Tidak ada teks yang terekstrak.'}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
