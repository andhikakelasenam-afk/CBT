# Panduan Integrasi Supabase, GitHub & Vercel — CBT Cerdas Kelas 6 SD

## 1. Setup Proyek Supabase

1. Buat proyek baru di [supabase.com](https://supabase.com).
2. Buka **SQL Editor** pada dashboard Supabase.
3. Salin dan jalankan seluruh isi file `supabase/migrations/0001_initial_schema.sql`.
4. Salin dan jalankan `supabase/seed.sql` untuk mengisi master Kelas (6A, 6B, 6C) dan Mata Pelajaran Kelas 6 SD.
5. Pastikan Storage bucket **`cbt-assets`** sudah terbentuk (otomatis dibuat oleh migration di atas).

## 2. Buat Akun Admin Pertama

1. Buka **Authentication → Users → Add User** di Supabase Dashboard, buat akun Admin Anda.
2. Buka **SQL Editor** dan jalankan:
   ```sql
   UPDATE public.profiles
   SET role = 'admin', full_name = 'Administrator Sekolah'
   WHERE email = 'email-admin-anda@sekolah.sch.id';
   ```
3. Setelah login sebagai Admin di aplikasi, Anda dapat menambahkan akun **Guru** dan **Siswa** melalui menu **Pengguna & Kelas**.

## 3. Environment Variables (`.env` / AI Studio Secrets / Vercel)

| Nama Variabel | Sifat | Keterangan |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | Publik (Browser) | Project URL Supabase (`https://xxx.supabase.co`) |
| `VITE_SUPABASE_ANON_KEY` | Publik (Browser) | Anon/Publishable Key (diamankan oleh RLS) |
| `SUPABASE_URL` | Server Only | Sama dengan Project URL Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | **Rahasia (Server Only)** | Service Role Key untuk route `/api/admin-users` |
| `GEMINI_API_KEY` | **Rahasia (Server Only)** | API Key Gemini untuk ekstraksi PDF, generator soal, & rubrik uraian |
| `APP_URL` | Server Only | URL produksi Vercel/domain untuk validasi CORS |

> **Penting:** Jangan pernah menaruh `SUPABASE_SERVICE_ROLE_KEY` atau `GEMINI_API_KEY` dengan awalan `VITE_`.

## 4. Deploy ke GitHub & Vercel

1. Push repository ini ke GitHub (pastikan file `.env` tidak ikut ter-commit; sudah terlindungi `.gitignore`).
2. Di Vercel, pilih **Add New → Project** dan import repository GitHub tersebut.
3. Framework preset otomatis terdeteksi **Vite** (`vercel.json` sudah disertakan).
4. Isi seluruh **Environment Variables** pada tabel di atas di pengaturan Vercel.
5. Klik **Deploy**. Endpoint `/api/health`, `/api/extract-pdf`, `/api/generate-questions`, `/api/grade-essay`, `/api/grade-attempt`, dan `/api/admin-users` berjalan otomatis sebagai Vercel Serverless Functions.
