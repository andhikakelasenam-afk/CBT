-- ============================================================================
-- CBT CERDAS KELAS 6 SD — Supabase Initial Schema Migration
-- File: supabase/migrations/0001_initial_schema.sql
-- Jalankan melalui Supabase SQL Editor atau `supabase db push`.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. ENUMS
-- ----------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE public.user_role AS ENUM ('admin', 'guru', 'siswa');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.question_type AS ENUM (
    'pg',
    'pg_kompleks',
    'benar_salah',
    'menjodohkan',
    'isian_singkat',
    'uraian'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.difficulty_level AS ENUM ('mudah', 'sedang', 'sulit');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.exam_status AS ENUM ('draft', 'aktif', 'selesai', 'arsip');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.attempt_status AS ENUM ('berlangsung', 'dikumpulkan', 'dinilai');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ----------------------------------------------------------------------------
-- 2. TABLES & RELATIONS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.schools (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  npsn TEXT,
  academic_year TEXT NOT NULL DEFAULT '2026/2027',
  semester TEXT NOT NULL DEFAULT 'Ganjil',
  principal_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.classes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID REFERENCES public.schools(id) ON DELETE SET NULL,
  name TEXT NOT NULL UNIQUE,
  grade_level INT NOT NULL DEFAULT 6 CHECK (grade_level BETWEEN 1 AND 6),
  academic_year TEXT NOT NULL DEFAULT '2026/2027',
  homeroom_teacher TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.subjects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  short_label TEXT NOT NULL DEFAULT 'MP',
  accent_color TEXT NOT NULL DEFAULT '#54B7A6',
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT,
  full_name TEXT NOT NULL DEFAULT 'Pengguna Baru',
  role public.user_role NOT NULL DEFAULT 'siswa',
  nisn_nip TEXT,
  class_id UUID REFERENCES public.classes(id) ON DELETE SET NULL,
  avatar_url TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.materials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  subject_id UUID NOT NULL REFERENCES public.subjects(id) ON DELETE RESTRICT,
  class_id UUID REFERENCES public.classes(id) ON DELETE SET NULL,
  file_name TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  file_size_bytes BIGINT NOT NULL DEFAULT 0,
  mime_type TEXT NOT NULL DEFAULT 'application/pdf',
  page_count INT NOT NULL DEFAULT 0,
  extracted_text TEXT NOT NULL DEFAULT '',
  summary TEXT,
  uploaded_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id UUID NOT NULL REFERENCES public.subjects(id) ON DELETE RESTRICT,
  material_id UUID REFERENCES public.materials(id) ON DELETE SET NULL,
  question_type public.question_type NOT NULL,
  difficulty public.difficulty_level NOT NULL DEFAULT 'sedang',
  topic TEXT,
  stem TEXT NOT NULL,
  image_url TEXT,
  image_alt TEXT,
  -- Format options_json berdasarkan tipe soal:
  -- pg / pg_kompleks: [{"id":"A","text":"...","image_url":null}, ...]
  -- benar_salah: [{"id":"B","text":"Benar"},{"id":"S","text":"Salah"}]
  -- menjodohkan: {"left":[{"id":"L1","text":"..."}],"right":[{"id":"R1","text":"..."}]}
  -- isian_singkat / uraian: null
  options_json JSONB,
  points NUMERIC(6,2) NOT NULL DEFAULT 10 CHECK (points > 0),
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'ai_gemini')),
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Tabel terpisah untuk kunci jawaban & rubrik agar siswa TIDAK PERNAH bisa membaca kunci lewat RLS
CREATE TABLE IF NOT EXISTS public.question_answer_keys (
  question_id UUID PRIMARY KEY REFERENCES public.questions(id) ON DELETE CASCADE,
  -- Format answer_key_json:
  -- pg: {"correct":"A"}
  -- pg_kompleks: {"correct":["A","C"]}
  -- benar_salah: {"correct":"B"}
  -- menjodohkan: {"pairs":{"L1":"R2","L2":"R1"}}
  -- isian_singkat: {"accepted":["soekarno","ir. soekarno"],"case_sensitive":false}
  -- uraian: {"keywords":["fotosintesis","klorofil"]}
  answer_key_json JSONB NOT NULL,
  rubric TEXT,
  explanation TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.exams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT,
  subject_id UUID NOT NULL REFERENCES public.subjects(id) ON DELETE RESTRICT,
  class_id UUID REFERENCES public.classes(id) ON DELETE SET NULL,
  duration_minutes INT NOT NULL DEFAULT 60 CHECK (duration_minutes BETWEEN 5 AND 300),
  -- Pengaturan jumlah soal fleksibel: jumlah soal yang diujikan kepada siswa
  question_count INT NOT NULL DEFAULT 10 CHECK (question_count BETWEEN 1 AND 200),
  randomize_questions BOOLEAN NOT NULL DEFAULT true,
  randomize_options BOOLEAN NOT NULL DEFAULT true,
  kkm NUMERIC(5,2) NOT NULL DEFAULT 75 CHECK (kkm BETWEEN 0 AND 100),
  status public.exam_status NOT NULL DEFAULT 'draft',
  token_code TEXT,
  scheduled_start TIMESTAMPTZ,
  scheduled_end TIMESTAMPTZ,
  show_result_to_student BOOLEAN NOT NULL DEFAULT true,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.exam_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id UUID NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
  order_index INT NOT NULL DEFAULT 0,
  weight NUMERIC(6,2) NOT NULL DEFAULT 10 CHECK (weight > 0),
  UNIQUE (exam_id, question_id)
);

CREATE TABLE IF NOT EXISTS public.exam_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id UUID NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  server_deadline_at TIMESTAMPTZ NOT NULL,
  submitted_at TIMESTAMPTZ,
  status public.attempt_status NOT NULL DEFAULT 'berlangsung',
  question_order_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  option_order_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  auto_score NUMERIC(6,2) NOT NULL DEFAULT 0,
  manual_score NUMERIC(6,2) NOT NULL DEFAULT 0,
  max_possible_score NUMERIC(6,2) NOT NULL DEFAULT 0,
  final_score NUMERIC(5,2),
  is_passed BOOLEAN,
  auto_submitted BOOLEAN NOT NULL DEFAULT false,
  tab_switch_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (exam_id, student_id)
);

CREATE TABLE IF NOT EXISTS public.exam_answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id UUID NOT NULL REFERENCES public.exam_attempts(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
  answer_json JSONB,
  is_flagged BOOLEAN NOT NULL DEFAULT false,
  is_correct BOOLEAN,
  score_awarded NUMERIC(6,2),
  max_points NUMERIC(6,2) NOT NULL DEFAULT 10,
  teacher_feedback TEXT,
  graded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  graded_at TIMESTAMPTZ,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (attempt_id, question_id)
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  details_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 3. INDEXES
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles(role);
CREATE INDEX IF NOT EXISTS idx_profiles_class ON public.profiles(class_id);
CREATE INDEX IF NOT EXISTS idx_materials_subject ON public.materials(subject_id);
CREATE INDEX IF NOT EXISTS idx_questions_subject_type ON public.questions(subject_id, question_type);
CREATE INDEX IF NOT EXISTS idx_exams_status_class ON public.exams(status, class_id);
CREATE INDEX IF NOT EXISTS idx_exam_questions_exam ON public.exam_questions(exam_id, order_index);
CREATE INDEX IF NOT EXISTS idx_exam_attempts_exam_status ON public.exam_attempts(exam_id, status);
CREATE INDEX IF NOT EXISTS idx_exam_attempts_student ON public.exam_attempts(student_id);
CREATE INDEX IF NOT EXISTS idx_exam_answers_attempt ON public.exam_answers(attempt_id);

-- ----------------------------------------------------------------------------
-- 4. TRIGGERS (updated_at & auto profile creation with LEAST PRIVILEGE role)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'schools', 'classes', 'subjects', 'profiles', 'materials',
    'questions', 'question_answer_keys', 'exams', 'exam_attempts'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I;', t, t);
    EXECUTE format(
      'CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();',
      t, t
    );
  END LOOP;
END $$;

-- Pendaftaran mandiri SELALU menetapkan role 'siswa' (tidak mempercayai metadata dari browser).
-- Promosi ke 'admin' atau 'guru' hanya melalui Admin API / SQL Editor.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, role)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NULLIF(trim(NEW.raw_user_meta_data ->> 'full_name'), ''), split_part(COALESCE(NEW.email, 'Pengguna'), '@', 1)),
    'siswa'
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ----------------------------------------------------------------------------
-- 5. SECURITY DEFINER ROLE HELPERS
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_my_role()
RETURNS public.user_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid() AND is_active = true LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.get_my_role() = 'admin', false);
$$;

CREATE OR REPLACE FUNCTION public.is_teacher_or_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.get_my_role() IN ('admin', 'guru'), false);
$$;

CREATE OR REPLACE FUNCTION public.get_my_class_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT class_id FROM public.profiles WHERE id = auth.uid() LIMIT 1;
$$;

-- ----------------------------------------------------------------------------
-- 6. SERVER-SIDE EXAM & GRADING RPC FUNCTIONS
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.start_exam_attempt(
  p_exam_id UUID,
  p_token_code TEXT DEFAULT NULL
)
RETURNS public.exam_attempts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_role public.user_role;
  v_class_id UUID;
  v_exam public.exams;
  v_existing public.exam_attempts;
  v_question_ids UUID[];
  v_total_available INT;
  v_limit INT;
  v_deadline TIMESTAMPTZ;
  v_new_attempt public.exam_attempts;
  v_max_score NUMERIC(6,2) := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Autentikasi diperlukan.';
  END IF;

  SELECT role, class_id INTO v_role, v_class_id
  FROM public.profiles WHERE id = v_user_id AND is_active = true;

  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Profil pengguna tidak aktif atau tidak ditemukan.';
  END IF;

  SELECT * INTO v_exam FROM public.exams WHERE id = p_exam_id;
  IF v_exam.id IS NULL THEN
    RAISE EXCEPTION 'Paket ujian tidak ditemukan.';
  END IF;

  IF v_exam.status <> 'aktif' THEN
    RAISE EXCEPTION 'Ujian ini belum aktif atau sudah ditutup.';
  END IF;

  IF v_exam.class_id IS NOT NULL AND v_role = 'siswa' AND v_exam.class_id <> v_class_id THEN
    RAISE EXCEPTION 'Ujian ini tidak ditujukan untuk kelas Anda.';
  END IF;

  IF v_exam.scheduled_start IS NOT NULL AND now() < v_exam.scheduled_start THEN
    RAISE EXCEPTION 'Ujian belum dimulai.';
  END IF;

  IF v_exam.scheduled_end IS NOT NULL AND now() > v_exam.scheduled_end THEN
    RAISE EXCEPTION 'Jadwal ujian telah berakhir.';
  END IF;

  -- Jika attempt sudah ada, kembalikan attempt yang sama (resume ujian)
  SELECT * INTO v_existing
  FROM public.exam_attempts
  WHERE exam_id = p_exam_id AND student_id = v_user_id;

  IF v_existing.id IS NOT NULL THEN
    RETURN v_existing;
  END IF;

  -- Cek token ujian jika diaktifkan
  IF v_exam.token_code IS NOT NULL AND length(trim(v_exam.token_code)) > 0 THEN
    IF upper(trim(COALESCE(p_token_code, ''))) <> upper(trim(v_exam.token_code)) THEN
      RAISE EXCEPTION 'Token ujian tidak sesuai.';
    END IF;
  END IF;

  -- Pilih soal sesuai pengaturan jumlah soal fleksibel (question_count)
  SELECT COUNT(*) INTO v_total_available FROM public.exam_questions WHERE exam_id = p_exam_id;
  IF v_total_available = 0 THEN
    RAISE EXCEPTION 'Paket ujian belum memiliki soal.';
  END IF;

  v_limit := LEAST(v_exam.question_count, v_total_available);

  IF v_exam.randomize_questions THEN
    SELECT array_agg(eq.question_id) INTO v_question_ids
    FROM (
      SELECT question_id
      FROM public.exam_questions
      WHERE exam_id = p_exam_id
      ORDER BY random()
      LIMIT v_limit
    ) eq;
  ELSE
    SELECT array_agg(eq.question_id) INTO v_question_ids
    FROM (
      SELECT question_id
      FROM public.exam_questions
      WHERE exam_id = p_exam_id
      ORDER BY order_index ASC, id ASC
      LIMIT v_limit
    ) eq;
  END IF;

  SELECT COALESCE(SUM(weight), 0) INTO v_max_score
  FROM public.exam_questions
  WHERE exam_id = p_exam_id AND question_id = ANY(v_question_ids);

  v_deadline := now() + make_interval(mins => v_exam.duration_minutes);
  IF v_exam.scheduled_end IS NOT NULL AND v_exam.scheduled_end < v_deadline THEN
    v_deadline := v_exam.scheduled_end;
  END IF;

  INSERT INTO public.exam_attempts (
    exam_id, student_id, started_at, server_deadline_at, status,
    question_order_json, max_possible_score
  )
  VALUES (
    p_exam_id, v_user_id, now(), v_deadline, 'berlangsung',
    to_jsonb(v_question_ids), v_max_score
  )
  RETURNING * INTO v_new_attempt;

  -- Siapkan baris jawaban kosong agar progres terdata dan bobot terkunci
  INSERT INTO public.exam_answers (attempt_id, question_id, max_points)
  SELECT v_new_attempt.id, eq.question_id, eq.weight
  FROM public.exam_questions eq
  WHERE eq.exam_id = p_exam_id AND eq.question_id = ANY(v_question_ids)
  ON CONFLICT (attempt_id, question_id) DO NOTHING;

  RETURN v_new_attempt;
END;
$$;

-- Helper: hitung ulang nilai total attempt setelah koreksi otomatis / manual
CREATE OR REPLACE FUNCTION public.recalculate_attempt_score(p_attempt_id UUID)
RETURNS public.exam_attempts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_attempt public.exam_attempts;
  v_exam public.exams;
  v_auto NUMERIC(6,2) := 0;
  v_manual NUMERIC(6,2) := 0;
  v_max NUMERIC(6,2) := 0;
  v_pending_manual INT := 0;
  v_final NUMERIC(5,2) := NULL;
  v_status public.attempt_status;
BEGIN
  SELECT * INTO v_attempt FROM public.exam_attempts WHERE id = p_attempt_id;
  IF v_attempt.id IS NULL THEN
    RAISE EXCEPTION 'Attempt ujian tidak ditemukan.';
  END IF;

  SELECT * INTO v_exam FROM public.exams WHERE id = v_attempt.exam_id;

  SELECT
    COALESCE(SUM(CASE WHEN q.question_type <> 'uraian' THEN COALESCE(ea.score_awarded, 0) ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN q.question_type = 'uraian' THEN COALESCE(ea.score_awarded, 0) ELSE 0 END), 0),
    COALESCE(SUM(ea.max_points), 0),
    COUNT(*) FILTER (WHERE q.question_type = 'uraian' AND ea.score_awarded IS NULL)
  INTO v_auto, v_manual, v_max, v_pending_manual
  FROM public.exam_answers ea
  JOIN public.questions q ON q.id = ea.question_id
  WHERE ea.attempt_id = p_attempt_id;

  IF v_max > 0 THEN
    v_final := ROUND(((v_auto + v_manual) / v_max) * 100.0, 2);
  ELSE
    v_final := 0;
  END IF;

  IF v_attempt.status = 'berlangsung' THEN
    v_status := 'berlangsung';
  ELSIF v_pending_manual > 0 THEN
    v_status := 'dikumpulkan';
  ELSE
    v_status := 'dinilai';
  END IF;

  UPDATE public.exam_attempts
  SET
    auto_score = v_auto,
    manual_score = v_manual,
    max_possible_score = v_max,
    final_score = v_final,
    is_passed = CASE WHEN v_status = 'dinilai' THEN v_final >= v_exam.kkm ELSE NULL END,
    status = v_status
  WHERE id = p_attempt_id
  RETURNING * INTO v_attempt;

  RETURN v_attempt;
END;
$$;

-- Submit ujian + penilaian otomatis 5 tipe soal objektif di dalam PostgreSQL
CREATE OR REPLACE FUNCTION public.submit_and_grade_attempt(
  p_attempt_id UUID,
  p_is_auto BOOLEAN DEFAULT false
)
RETURNS public.exam_attempts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_attempt public.exam_attempts;
  v_row RECORD;
  v_is_correct BOOLEAN;
  v_awarded NUMERIC(6,2);
  v_user_val TEXT;
  v_key_val TEXT;
  v_user_arr TEXT[];
  v_key_arr TEXT[];
  v_pair_key TEXT;
  v_pair_total INT;
  v_pair_correct INT;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Autentikasi diperlukan.';
  END IF;

  SELECT * INTO v_attempt FROM public.exam_attempts WHERE id = p_attempt_id;
  IF v_attempt.id IS NULL THEN
    RAISE EXCEPTION 'Attempt tidak ditemukan.';
  END IF;

  IF v_attempt.student_id <> v_user_id AND NOT public.is_teacher_or_admin() THEN
    RAISE EXCEPTION 'Anda tidak memiliki akses untuk mengumpulkan ujian ini.';
  END IF;

  IF v_attempt.status <> 'berlangsung' THEN
    RETURN v_attempt;
  END IF;

  -- Tandai sudah dikumpulkan dulu
  UPDATE public.exam_attempts
  SET
    status = 'dikumpulkan',
    submitted_at = now(),
    auto_submitted = p_is_auto OR (now() >= server_deadline_at)
  WHERE id = p_attempt_id;

  -- Nilai otomatis setiap tipe soal kecuali uraian
  FOR v_row IN
    SELECT
      ea.id AS answer_id,
      ea.answer_json,
      ea.max_points,
      q.question_type,
      ak.answer_key_json
    FROM public.exam_answers ea
    JOIN public.questions q ON q.id = ea.question_id
    LEFT JOIN public.question_answer_keys ak ON ak.question_id = q.id
    WHERE ea.attempt_id = p_attempt_id
  LOOP
    v_is_correct := NULL;
    v_awarded := NULL;

    IF v_row.question_type = 'uraian' THEN
      -- Dikosongkan untuk koreksi manual guru
      CONTINUE;
    ELSIF v_row.answer_key_json IS NULL OR v_row.answer_json IS NULL THEN
      v_is_correct := false;
      v_awarded := 0;
    ELSIF v_row.question_type IN ('pg', 'benar_salah') THEN
      v_user_val := upper(trim(COALESCE(v_row.answer_json ->> 'value', '')));
      v_key_val := upper(trim(COALESCE(v_row.answer_key_json ->> 'correct', '')));
      v_is_correct := (v_user_val <> '' AND v_user_val = v_key_val);
      v_awarded := CASE WHEN v_is_correct THEN v_row.max_points ELSE 0 END;
    ELSIF v_row.question_type = 'pg_kompleks' THEN
      SELECT COALESCE(array_agg(upper(trim(x)) ORDER BY upper(trim(x))), ARRAY[]::TEXT[])
      INTO v_user_arr
      FROM jsonb_array_elements_text(COALESCE(v_row.answer_json -> 'values', '[]'::jsonb)) x;

      SELECT COALESCE(array_agg(upper(trim(x)) ORDER BY upper(trim(x))), ARRAY[]::TEXT[])
      INTO v_key_arr
      FROM jsonb_array_elements_text(COALESCE(v_row.answer_key_json -> 'correct', '[]'::jsonb)) x;

      v_is_correct := (array_length(v_key_arr, 1) > 0 AND v_user_arr = v_key_arr);
      v_awarded := CASE WHEN v_is_correct THEN v_row.max_points ELSE 0 END;
    ELSIF v_row.question_type = 'menjodohkan' THEN
      v_pair_total := 0;
      v_pair_correct := 0;
      FOR v_pair_key IN
        SELECT key FROM jsonb_each_text(COALESCE(v_row.answer_key_json -> 'pairs', '{}'::jsonb))
      LOOP
        v_pair_total := v_pair_total + 1;
        IF COALESCE(v_row.answer_json -> 'pairs' ->> v_pair_key, '') =
           COALESCE(v_row.answer_key_json -> 'pairs' ->> v_pair_key, '__NONE__') THEN
          v_pair_correct := v_pair_correct + 1;
        END IF;
      END LOOP;
      IF v_pair_total > 0 THEN
        v_is_correct := (v_pair_correct = v_pair_total);
        v_awarded := ROUND((v_pair_correct::NUMERIC / v_pair_total::NUMERIC) * v_row.max_points, 2);
      ELSE
        v_is_correct := false;
        v_awarded := 0;
      END IF;
    ELSIF v_row.question_type = 'isian_singkat' THEN
      v_user_val := trim(COALESCE(v_row.answer_json ->> 'text', ''));
      IF COALESCE((v_row.answer_key_json ->> 'case_sensitive')::BOOLEAN, false) THEN
        v_is_correct := EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(COALESCE(v_row.answer_key_json -> 'accepted', '[]'::jsonb)) a
          WHERE trim(a) = v_user_val AND v_user_val <> ''
        );
      ELSE
        v_is_correct := EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(COALESCE(v_row.answer_key_json -> 'accepted', '[]'::jsonb)) a
          WHERE lower(trim(a)) = lower(v_user_val) AND v_user_val <> ''
        );
      END IF;
      v_awarded := CASE WHEN v_is_correct THEN v_row.max_points ELSE 0 END;
    END IF;

    UPDATE public.exam_answers
    SET
      is_correct = v_is_correct,
      score_awarded = v_awarded,
      graded_at = now()
    WHERE id = v_row.answer_id;
  END LOOP;

  RETURN public.recalculate_attempt_score(p_attempt_id);
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. ROW-LEVEL SECURITY (RLS) — STRICT ROLE-BASED ACCESS CONTROL
-- ----------------------------------------------------------------------------
ALTER TABLE public.schools ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.classes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.question_answer_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- Schools, Classes, Subjects: readable by authenticated users, writable by Admin
DROP POLICY IF EXISTS "schools_select_auth" ON public.schools;
CREATE POLICY "schools_select_auth" ON public.schools FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "schools_write_admin" ON public.schools;
CREATE POLICY "schools_write_admin" ON public.schools FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "classes_select_auth" ON public.classes;
CREATE POLICY "classes_select_auth" ON public.classes FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "classes_write_admin" ON public.classes;
CREATE POLICY "classes_write_admin" ON public.classes FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "subjects_select_auth" ON public.subjects;
CREATE POLICY "subjects_select_auth" ON public.subjects FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "subjects_write_admin" ON public.subjects;
CREATE POLICY "subjects_write_admin" ON public.subjects FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Profiles: user reads/updates own safe fields; guru/admin read roster; admin manages all
DROP POLICY IF EXISTS "profiles_select_self_or_staff" ON public.profiles;
CREATE POLICY "profiles_select_self_or_staff" ON public.profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.is_teacher_or_admin());

DROP POLICY IF EXISTS "profiles_update_self_safe" ON public.profiles;
CREATE POLICY "profiles_update_self_safe" ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid())
  WITH CHECK (
    id = auth.uid()
    AND role = (SELECT role FROM public.profiles WHERE id = auth.uid())
    AND is_active = (SELECT is_active FROM public.profiles WHERE id = auth.uid())
  );

DROP POLICY IF EXISTS "profiles_admin_all" ON public.profiles;
CREATE POLICY "profiles_admin_all" ON public.profiles
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- Materials: Guru & Admin full CRUD; Siswa can read materials for their class or general
DROP POLICY IF EXISTS "materials_select_policy" ON public.materials;
CREATE POLICY "materials_select_policy" ON public.materials
  FOR SELECT TO authenticated
  USING (
    public.is_teacher_or_admin()
    OR class_id IS NULL
    OR class_id = public.get_my_class_id()
  );

DROP POLICY IF EXISTS "materials_write_staff" ON public.materials;
CREATE POLICY "materials_write_staff" ON public.materials
  FOR INSERT TO authenticated
  WITH CHECK (public.is_teacher_or_admin() AND uploaded_by = auth.uid());

DROP POLICY IF EXISTS "materials_update_staff" ON public.materials;
CREATE POLICY "materials_update_staff" ON public.materials
  FOR UPDATE TO authenticated
  USING (public.is_admin() OR uploaded_by = auth.uid())
  WITH CHECK (public.is_admin() OR uploaded_by = auth.uid());

DROP POLICY IF EXISTS "materials_delete_staff" ON public.materials;
CREATE POLICY "materials_delete_staff" ON public.materials
  FOR DELETE TO authenticated
  USING (public.is_admin() OR uploaded_by = auth.uid());

-- Questions: Staff full access; Siswa ONLY sees questions belonging to their active attempt
DROP POLICY IF EXISTS "questions_select_staff_or_attempt" ON public.questions;
CREATE POLICY "questions_select_staff_or_attempt" ON public.questions
  FOR SELECT TO authenticated
  USING (
    public.is_teacher_or_admin()
    OR EXISTS (
      SELECT 1
      FROM public.exam_attempts ea
      JOIN public.exam_answers ans ON ans.attempt_id = ea.id
      WHERE ea.student_id = auth.uid() AND ans.question_id = questions.id
    )
  );

DROP POLICY IF EXISTS "questions_insert_staff" ON public.questions;
CREATE POLICY "questions_insert_staff" ON public.questions
  FOR INSERT TO authenticated
  WITH CHECK (public.is_teacher_or_admin() AND created_by = auth.uid());

DROP POLICY IF EXISTS "questions_update_staff" ON public.questions;
CREATE POLICY "questions_update_staff" ON public.questions
  FOR UPDATE TO authenticated
  USING (public.is_admin() OR created_by = auth.uid())
  WITH CHECK (public.is_admin() OR created_by = auth.uid());

DROP POLICY IF EXISTS "questions_delete_staff" ON public.questions;
CREATE POLICY "questions_delete_staff" ON public.questions
  FOR DELETE TO authenticated
  USING (public.is_admin() OR created_by = auth.uid());

-- Question Answer Keys: STRICTLY Admin & Guru only (students NEVER read keys!)
DROP POLICY IF EXISTS "answer_keys_staff_only" ON public.question_answer_keys;
CREATE POLICY "answer_keys_staff_only" ON public.question_answer_keys
  FOR ALL TO authenticated
  USING (public.is_teacher_or_admin())
  WITH CHECK (public.is_teacher_or_admin());

-- Exams: Staff full CRUD; Siswa sees active exams for their class (or all classes)
DROP POLICY IF EXISTS "exams_select_policy" ON public.exams;
CREATE POLICY "exams_select_policy" ON public.exams
  FOR SELECT TO authenticated
  USING (
    public.is_teacher_or_admin()
    OR (status = 'aktif' AND (class_id IS NULL OR class_id = public.get_my_class_id()))
  );

DROP POLICY IF EXISTS "exams_insert_staff" ON public.exams;
CREATE POLICY "exams_insert_staff" ON public.exams
  FOR INSERT TO authenticated
  WITH CHECK (public.is_teacher_or_admin() AND created_by = auth.uid());

DROP POLICY IF EXISTS "exams_update_staff" ON public.exams;
CREATE POLICY "exams_update_staff" ON public.exams
  FOR UPDATE TO authenticated
  USING (public.is_admin() OR created_by = auth.uid())
  WITH CHECK (public.is_admin() OR created_by = auth.uid());

DROP POLICY IF EXISTS "exams_delete_staff" ON public.exams;
CREATE POLICY "exams_delete_staff" ON public.exams
  FOR DELETE TO authenticated
  USING (public.is_admin() OR created_by = auth.uid());

-- Exam Questions: Staff manage; Siswa can read only rows of exams they started
DROP POLICY IF EXISTS "exam_questions_select" ON public.exam_questions;
CREATE POLICY "exam_questions_select" ON public.exam_questions
  FOR SELECT TO authenticated
  USING (
    public.is_teacher_or_admin()
    OR EXISTS (
      SELECT 1 FROM public.exam_attempts ea
      WHERE ea.exam_id = exam_questions.exam_id AND ea.student_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "exam_questions_write_staff" ON public.exam_questions;
CREATE POLICY "exam_questions_write_staff" ON public.exam_questions
  FOR ALL TO authenticated
  USING (public.is_teacher_or_admin())
  WITH CHECK (public.is_teacher_or_admin());

-- Exam Attempts: Siswa sees own attempts; Staff sees all
DROP POLICY IF EXISTS "attempts_select" ON public.exam_attempts;
CREATE POLICY "attempts_select" ON public.exam_attempts
  FOR SELECT TO authenticated
  USING (student_id = auth.uid() OR public.is_teacher_or_admin());

DROP POLICY IF EXISTS "attempts_update_tab_count_student" ON public.exam_attempts;
CREATE POLICY "attempts_update_tab_count_student" ON public.exam_attempts
  FOR UPDATE TO authenticated
  USING (
    public.is_teacher_or_admin()
    OR (student_id = auth.uid() AND status = 'berlangsung' AND now() <= server_deadline_at + interval '15 seconds')
  )
  WITH CHECK (
    public.is_teacher_or_admin()
    OR (student_id = auth.uid() AND status = 'berlangsung')
  );

-- Exam Answers: Siswa reads/updates answers ONLY while attempt is ongoing & before server deadline
DROP POLICY IF EXISTS "answers_select" ON public.exam_answers;
CREATE POLICY "answers_select" ON public.exam_answers
  FOR SELECT TO authenticated
  USING (
    public.is_teacher_or_admin()
    OR EXISTS (
      SELECT 1 FROM public.exam_attempts ea
      WHERE ea.id = exam_answers.attempt_id AND ea.student_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "answers_update_student_active" ON public.exam_answers;
CREATE POLICY "answers_update_student_active" ON public.exam_answers
  FOR UPDATE TO authenticated
  USING (
    public.is_teacher_or_admin()
    OR EXISTS (
      SELECT 1 FROM public.exam_attempts ea
      WHERE ea.id = exam_answers.attempt_id
        AND ea.student_id = auth.uid()
        AND ea.status = 'berlangsung'
        AND now() <= ea.server_deadline_at + interval '15 seconds'
    )
  )
  WITH CHECK (
    public.is_teacher_or_admin()
    OR EXISTS (
      SELECT 1 FROM public.exam_attempts ea
      WHERE ea.id = exam_answers.attempt_id
        AND ea.student_id = auth.uid()
        AND ea.status = 'berlangsung'
    )
  );

-- Audit Logs: Admin reads; authenticated inserts own action logs
DROP POLICY IF EXISTS "audit_select_admin" ON public.audit_logs;
CREATE POLICY "audit_select_admin" ON public.audit_logs
  FOR SELECT TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "audit_insert_self" ON public.audit_logs;
CREATE POLICY "audit_insert_self" ON public.audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (actor_id = auth.uid());

-- ----------------------------------------------------------------------------
-- 8. SUPABASE STORAGE BUCKET & POLICIES (PDF Materi & Gambar Soal)
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'cbt-assets',
  'cbt-assets',
  false,
  15728640, -- 15 MB
  ARRAY['application/pdf', 'image/png', 'image/jpeg', 'image/webp']
)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "cbt_assets_read_auth" ON storage.objects;
CREATE POLICY "cbt_assets_read_auth" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'cbt-assets');

DROP POLICY IF EXISTS "cbt_assets_write_staff" ON storage.objects;
CREATE POLICY "cbt_assets_write_staff" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'cbt-assets' AND public.is_teacher_or_admin());

DROP POLICY IF EXISTS "cbt_assets_delete_staff" ON storage.objects;
CREATE POLICY "cbt_assets_delete_staff" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'cbt-assets' AND public.is_teacher_or_admin());
