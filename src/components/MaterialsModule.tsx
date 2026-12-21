import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  FileText,
  Link2,
  Trash2,
} from 'lucide-react';
import type { ClassItem, MaterialItem, Profile, SubjectItem } from '../types/cbt';
import { importMaterialFromUrl } from '../lib/api';
import { STORAGE_BUCKET, supabase } from '../lib/supabase';
import { formatDateTimeId, formatFileSize } from '../lib/utils';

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
  const [sourceUrl, setSourceUrl] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [classId, setClassId] = useState('');
  const [generateSummary, setGenerateSummary] = useState(true);
  const [importing, setImporting] = useState(false);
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
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat materi dari Supabase.');
    } finally {
      setLoading(false);
    }
  }, [subjectId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleImportFromUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !sourceUrl.trim() || !subjectId) return;

    setImporting(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const subjectName = subjects.find((subject) => subject.id === subjectId)?.name || '';
      const imported = await importMaterialFromUrl({
        url: sourceUrl.trim(),
        generateSummary,
        subjectName,
      });

      const suggestedTitle = imported.fileName.replace(/\.(pdf|txt)$/i, '').replace(/[-_]+/g, ' ');
      const { error: dbErr } = await supabase.from('materials').insert({
        title: title.trim() || suggestedTitle || 'Materi Online',
        subject_id: subjectId,
        class_id: classId || null,
        file_name: imported.fileName,
        storage_path: '',
        file_size_bytes: imported.fileSizeBytes,
        mime_type: imported.mimeType,
        page_count: imported.pageCount,
        extracted_text: imported.extractedText,
        summary: imported.summary,
        source_type: 'link',
        source_url: sourceUrl.trim(),
        uploaded_by: profile.id,
      });

      if (dbErr) throw dbErr;

      setTitle('');
      setSourceUrl('');
      setSuccessMsg(
        imported.warning
          ? `Materi berhasil dibaca dan disimpan. ${imported.warning}`
          : imported.pageCount > 0
            ? `Materi berhasil dibaca (${imported.pageCount} halaman) dan siap digunakan untuk membuat soal AI.`
            : 'Dokumen Google Docs berhasil dibaca dan siap digunakan untuk membuat soal AI.',
      );
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membaca atau menyimpan materi dari tautan.');
    } finally {
      setImporting(false);
    }
  };

  const handleDelete = async (item: MaterialItem) => {
    if (!supabase) return;
    setErrorMsg(null);
    try {
      if ((item.source_type || 'upload') === 'upload' && item.storage_path) {
        const { error: storageError } = await supabase.storage
          .from(STORAGE_BUCKET)
          .remove([item.storage_path]);
        if (storageError) throw storageError;
      }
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
        <h1 className="text-xl sm:text-2xl font-bold text-[#1D2939]">Materi Online & Google Drive</h1>
        <p className="mt-1 text-sm text-[#5B6778]">
          Tempel tautan materi. Aplikasi akan membaca isi PDF atau Google Docs, menyimpan teksnya, dan menjadikannya sumber Generator Soal AI Gemini.
        </p>
      </div>

      {errorMsg && (
        <div className="flex items-start gap-2 rounded-2xl border border-[#FA6D56]/40 bg-[#FFF0ED] p-4 text-xs text-[#B42318]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="flex items-start gap-2 rounded-2xl border border-[#4FB3A2]/50 bg-[#EAF6F4] p-4 text-xs text-[#1E5C53]">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
        <form
          onSubmit={handleImportFromUrl}
          className="space-y-4 rounded-3xl border border-[#E5EBF0] bg-white p-5 sm:p-6 lg:col-span-5"
        >
          <div>
            <h2 className="text-base font-bold text-[#1D2939]">Tambahkan Materi dari Link</h2>
            <p className="mt-1 text-xs leading-relaxed text-[#7A8797]">
              Tidak perlu mengunggah file dari perangkat.
            </p>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#1D2939]">Judul Materi</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Contoh: Sistem Tata Surya Kelas 6"
              className="w-full rounded-xl border border-[#E5EBF0] px-3.5 py-2.5 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4FB3A2]"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#1D2939]">Mata Pelajaran</label>
              <select
                value={subjectId}
                onChange={(e) => setSubjectId(e.target.value)}
                required
                className="w-full rounded-xl border border-[#E5EBF0] bg-white px-3 py-2.5 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4FB3A2]"
              >
                {subjects.map((subject) => (
                  <option key={subject.id} value={subject.id}>
                    {subject.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#1D2939]">Kelas</label>
              <select
                value={classId}
                onChange={(e) => setClassId(e.target.value)}
                className="w-full rounded-xl border border-[#E5EBF0] bg-white px-3 py-2.5 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4FB3A2]"
              >
                <option value="">Semua Kelas 6</option>
                {classes.map((schoolClass) => (
                  <option key={schoolClass.id} value={schoolClass.id}>
                    {schoolClass.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#1D2939]">
              Link Materi Online / PDF / Google Drive / Google Docs
            </label>
            <div className="relative">
              <Link2 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7A8797]" />
              <input
                type="url"
                required
                value={sourceUrl}
                onChange={(e) => setSourceUrl(e.target.value)}
                placeholder="https://alamat-materi-atau-drive..."
                className="w-full rounded-xl border border-[#E5EBF0] py-3 pl-10 pr-3.5 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4FB3A2]"
              />
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-[#7A8797]">
              Link Google Drive harus diatur ke <strong>Siapa saja yang memiliki link — Pelihat</strong>. Ukuran PDF maksimal 8 MB.
            </p>
          </div>

          <label className="flex cursor-pointer items-start gap-2 text-xs text-[#475467]">
            <input
              type="checkbox"
              checked={generateSummary}
              onChange={(e) => setGenerateSummary(e.target.checked)}
              className="mt-0.5 rounded border-[#CBD5E1] text-[#4FB3A2]"
            />
            <span>Buat ringkasan otomatis dengan AI Gemini (bila aktif)</span>
          </label>

          <button
            type="submit"
            disabled={importing || !sourceUrl.trim() || !subjectId}
            className="w-full cursor-pointer rounded-xl bg-[#1713C7] px-4 py-3 text-sm font-semibold text-white hover:bg-[#2722D8] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {importing ? 'Membaca isi materi dari link...' : 'Baca Link & Simpan Materi'}
          </button>

          <div className="rounded-2xl bg-[#F5F6FF] p-3.5 text-[11px] leading-relaxed text-[#4B4B80]">
            <p className="font-bold">Jenis link yang didukung</p>
            <p className="mt-1">PDF publik, PDF Google Drive, dokumen Google Docs, atau halaman materi web publik. Halaman yang hanya tampil setelah menjalankan JavaScript mungkin tidak terbaca.</p>
          </div>
        </form>

        <div className="space-y-4 lg:col-span-7">
          <div className="rounded-3xl border border-[#E5EBF0] bg-white p-5 sm:p-6">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base font-bold text-[#1D2939]">Daftar Materi Tersimpan</h2>
              <span className="rounded-full bg-[#F0F1FF] px-2.5 py-1 text-[10px] font-semibold text-[#3430A8]">
                {materials.length} materi
              </span>
            </div>

            {loading ? (
              <p className="mt-4 text-xs text-[#5B6778]">Memuat data materi...</p>
            ) : materials.length === 0 ? (
              <div className="mt-4 rounded-2xl bg-[#F8FAFC] p-6 text-center text-xs text-[#5B6778]">
                Belum ada materi tersimpan. Tempel link materi pada formulir di samping.
              </div>
            ) : (
              <div className="mt-4 divide-y divide-[#EEF2F6]">
                {materials.map((material) => {
                  const isLink = material.source_type === 'link' || Boolean(material.source_url);
                  return (
                    <div key={material.id} className="flex items-start justify-between gap-3 py-3.5">
                      <button
                        type="button"
                        onClick={() => setActiveMaterial(material)}
                        className="flex min-w-0 cursor-pointer items-start gap-3 text-left"
                      >
                        <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${isLink ? 'bg-[#F0F1FF] text-[#3430A8]' : 'bg-[#EAF6F4] text-[#2E7D71]'}`}>
                          {isLink ? <Link2 className="h-4 w-4" /> : <FileText className="h-4 w-4" />}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-[#1D2939]">{material.title}</p>
                          <p className="mt-0.5 text-xs text-[#5B6778]">
                            {material.subject?.name || 'Umum'} ·{' '}
                            {material.page_count > 0 ? `${material.page_count} halaman` : isLink ? 'Dokumen online' : 'PDF'} ·{' '}
                            {formatDateTimeId(material.created_at)}
                          </p>
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-1">
                        {material.source_url && (
                          <a
                            href={material.source_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Buka sumber materi"
                            aria-label={`Buka sumber materi ${material.title}`}
                            className="rounded-lg p-2 text-[#3430A8] hover:bg-[#F0F1FF]"
                          >
                            <ExternalLink className="h-4 w-4" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDelete(material)}
                          className="cursor-pointer rounded-lg p-2 text-[#5B6778] hover:bg-[#FFF0ED] hover:text-[#DC4D36]"
                          aria-label={`Hapus ${material.title}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {activeMaterial && (
            <div className="space-y-3 rounded-3xl border border-[#E5EBF0] bg-white p-5 sm:p-6">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-[#1D2939]">Pratinjau Materi: {activeMaterial.title}</h3>
                  {activeMaterial.source_url && (
                    <a
                      href={activeMaterial.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-[#3430A8] hover:underline"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Buka sumber asli
                    </a>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setActiveMaterial(null)}
                  className="shrink-0 cursor-pointer text-xs font-medium text-[#5B6778] hover:text-[#1D2939]"
                >
                  Tutup
                </button>
              </div>

              {activeMaterial.summary && (
                <div className="whitespace-pre-line rounded-2xl bg-[#EAF6F4] p-4 text-xs leading-relaxed text-[#1E5C53]">
                  <p className="mb-1 font-semibold">Ringkasan AI Gemini:</p>
                  {activeMaterial.summary}
                </div>
              )}
              <div className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-2xl bg-[#F8FAFC] p-4 text-xs leading-relaxed text-[#334155] cbt-scroll">
                {activeMaterial.extracted_text || 'Tidak ada teks yang berhasil dibaca dari materi ini.'}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
