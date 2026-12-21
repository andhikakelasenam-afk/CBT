-- Prevent students from clearing the first-login password requirement from the client.
CREATE OR REPLACE FUNCTION public.prevent_client_change_student_password_flag()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.must_change_password IS DISTINCT FROM OLD.must_change_password
     AND current_user NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'Status ganti kata sandi hanya dapat diubah oleh sistem autentikasi.';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.prevent_client_change_student_password_flag()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS prevent_client_change_student_password_flag ON public.profiles;
CREATE TRIGGER prevent_client_change_student_password_flag
  BEFORE UPDATE OF must_change_password ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_client_change_student_password_flag();

-- Keep this helper in a non-exposed schema; it is called only from RLS policies and RPC logic.
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated;

CREATE OR REPLACE FUNCTION private.student_password_is_ready()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((
    SELECT p.role = 'siswa'::public.user_role
       AND p.is_active = true
       AND p.must_change_password = false
    FROM public.profiles AS p
    WHERE p.id = auth.uid()
  ), false);
$$;

REVOKE ALL ON FUNCTION private.student_password_is_ready() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.student_password_is_ready() TO authenticated;

DROP POLICY IF EXISTS materials_select_policy ON public.materials;
CREATE POLICY materials_select_policy ON public.materials
  FOR SELECT TO authenticated
  USING (
    public.is_teacher_or_admin()
    OR (
      private.student_password_is_ready()
      AND (class_id IS NULL OR class_id = public.get_my_class_id())
    )
  );

DROP POLICY IF EXISTS questions_select_staff_or_attempt ON public.questions;
CREATE POLICY questions_select_staff_or_attempt ON public.questions
  FOR SELECT TO authenticated
  USING (
    public.is_teacher_or_admin()
    OR (
      private.student_password_is_ready()
      AND EXISTS (
        SELECT 1
        FROM public.exam_attempts AS ea
        JOIN public.exam_answers AS ans ON ans.attempt_id = ea.id
        WHERE ea.student_id = auth.uid()
          AND ans.question_id = questions.id
      )
    )
  );

DROP POLICY IF EXISTS exams_select_policy ON public.exams;
CREATE POLICY exams_select_policy ON public.exams
  FOR SELECT TO authenticated
  USING (
    public.is_teacher_or_admin()
    OR (
      private.student_password_is_ready()
      AND status = 'aktif'
      AND (class_id IS NULL OR class_id = public.get_my_class_id())
    )
  );

DROP POLICY IF EXISTS exam_questions_select ON public.exam_questions;
CREATE POLICY exam_questions_select ON public.exam_questions
  FOR SELECT TO authenticated
  USING (
    public.is_teacher_or_admin()
    OR (
      private.student_password_is_ready()
      AND EXISTS (
        SELECT 1
        FROM public.exam_attempts AS ea
        WHERE ea.exam_id = exam_questions.exam_id
          AND ea.student_id = auth.uid()
      )
    )
  );

DROP POLICY IF EXISTS attempts_select ON public.exam_attempts;
CREATE POLICY attempts_select ON public.exam_attempts
  FOR SELECT TO authenticated
  USING (
    (student_id = auth.uid() AND private.student_password_is_ready())
    OR public.is_teacher_or_admin()
  );

DROP POLICY IF EXISTS attempts_update_tab_count_student ON public.exam_attempts;
CREATE POLICY attempts_update_tab_count_student ON public.exam_attempts
  FOR UPDATE TO authenticated
  USING (
    public.is_teacher_or_admin()
    OR (
      student_id = auth.uid()
      AND private.student_password_is_ready()
      AND status = 'berlangsung'
      AND now() <= server_deadline_at + interval '15 seconds'
    )
  )
  WITH CHECK (
    public.is_teacher_or_admin()
    OR (
      student_id = auth.uid()
      AND private.student_password_is_ready()
      AND status = 'berlangsung'
    )
  );

DROP POLICY IF EXISTS answers_select ON public.exam_answers;
CREATE POLICY answers_select ON public.exam_answers
  FOR SELECT TO authenticated
  USING (
    public.is_teacher_or_admin()
    OR (
      private.student_password_is_ready()
      AND EXISTS (
        SELECT 1
        FROM public.exam_attempts AS ea
        WHERE ea.id = exam_answers.attempt_id
          AND ea.student_id = auth.uid()
      )
    )
  );

DROP POLICY IF EXISTS answers_update_student_active ON public.exam_answers;
CREATE POLICY answers_update_student_active ON public.exam_answers
  FOR UPDATE TO authenticated
  USING (
    public.is_teacher_or_admin()
    OR (
      private.student_password_is_ready()
      AND EXISTS (
        SELECT 1
        FROM public.exam_attempts AS ea
        WHERE ea.id = exam_answers.attempt_id
          AND ea.student_id = auth.uid()
          AND ea.status = 'berlangsung'
          AND now() <= ea.server_deadline_at + interval '15 seconds'
      )
    )
  )
  WITH CHECK (
    public.is_teacher_or_admin()
    OR (
      private.student_password_is_ready()
      AND EXISTS (
        SELECT 1
        FROM public.exam_attempts AS ea
        WHERE ea.id = exam_answers.attempt_id
          AND ea.student_id = auth.uid()
          AND ea.status = 'berlangsung'
      )
    )
  );

DROP POLICY IF EXISTS cbt_assets_read_auth ON storage.objects;
CREATE POLICY cbt_assets_read_auth ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'cbt-assets'
    AND (
      public.is_teacher_or_admin()
      OR private.student_password_is_ready()
    )
  );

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

  IF v_role = 'siswa' AND NOT private.student_password_is_ready() THEN
    RAISE EXCEPTION 'Ganti kata sandi awal terlebih dahulu sebelum mengikuti ujian.';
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

  SELECT * INTO v_existing
  FROM public.exam_attempts
  WHERE exam_id = p_exam_id AND student_id = v_user_id;

  IF v_existing.id IS NOT NULL THEN
    RETURN v_existing;
  END IF;

  IF v_exam.token_code IS NOT NULL AND length(trim(v_exam.token_code)) > 0 THEN
    IF upper(trim(COALESCE(p_token_code, ''))) <> upper(trim(v_exam.token_code)) THEN
      RAISE EXCEPTION 'Token ujian tidak sesuai.';
    END IF;
  END IF;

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

  INSERT INTO public.exam_answers (attempt_id, question_id, max_points)
  SELECT v_new_attempt.id, eq.question_id, eq.weight
  FROM public.exam_questions eq
  WHERE eq.exam_id = p_exam_id AND eq.question_id = ANY(v_question_ids)
  ON CONFLICT (attempt_id, question_id) DO NOTHING;

  RETURN v_new_attempt;
END;
$$;
