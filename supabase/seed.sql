-- ============================================================================
-- CBT CERDAS KELAS 6 SD — Seed Data Referensi Awal (Idempoten)
-- File: supabase/seed.sql
-- Hanya mengisi data referensi master (sekolah, kelas, mata pelajaran).
-- TIDAK membuat akun password hardcoded. Buat akun Admin pertama di
-- Supabase Auth Dashboard lalu promosikan dengan query di bagian bawah file.
-- ============================================================================

INSERT INTO public.schools (name, academic_year, semester)
SELECT 'SDN Harapan Nusantara', '2026/2027', 'Ganjil'
WHERE NOT EXISTS (SELECT 1 FROM public.schools LIMIT 1);

INSERT INTO public.classes (name, grade_level, academic_year)
VALUES
  ('Kelas 6A', 6, '2026/2027'),
  ('Kelas 6B', 6, '2026/2027'),
  ('Kelas 6C', 6, '2026/2027')
ON CONFLICT (name) DO NOTHING;

INSERT INTO public.subjects (code, name, short_label, accent_color, description)
VALUES
  ('MTK', 'Matematika', 'M', '#F6C422', 'Bilangan, pecahan, geometri ruang, pengolahan data, dan pemecahan masalah.'),
  ('IPA', 'IPAS (Sains & Sosial)', 'I', '#54B7A6', 'Ekosistem, tata surya, energi, sistem tubuh, dan keragaman Indonesia.'),
  ('BIN', 'Bahasa Indonesia', 'B', '#FA6D56', 'Literasi membaca, ide pokok paragraf, teks eksplanasi, dan menulis.'),
  ('PPK', 'Pendidikan Pancasila', 'P', '#F4A2B2', 'Nilai Pancasila, hak dan kewajiban, norma, serta persatuan bangsa.'),
  ('BIG', 'Bahasa Inggris', 'E', '#6495ED', 'Kosakata harian, dialog sederhana, dan pemahaman teks pendek.'),
  ('SBDP', 'Seni Budaya & Prakarya', 'S', '#F59E0B', 'Seni rupa, musik daerah, tari tradisional, dan karya kreatif.')
ON CONFLICT (code) DO NOTHING;

-- ============================================================================
-- PROMOSI ADMIN PERTAMA (Jalankan manual setelah mendaftar via Supabase Auth)
-- ============================================================================
-- UPDATE public.profiles
-- SET role = 'admin', full_name = 'Administrator CBT'
-- WHERE email = 'email-admin-anda@sekolah.sch.id';
