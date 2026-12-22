-- Student grades are stored separately and remain hidden until published.
-- Existing completed grades are backfilled as already published.
CREATE TABLE IF NOT EXISTS public.exam_attempt_grades (
  attempt_id uuid PRIMARY KEY REFERENCES public.exam_attempts(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  exam_id uuid NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
  auto_score numeric(8,2) NOT NULL DEFAULT 0,
  manual_score numeric(8,2) NOT NULL DEFAULT 0,
  max_possible_score numeric(8,2) NOT NULL DEFAULT 0,
  final_score numeric(5,2) CHECK (final_score IS NULL OR final_score BETWEEN 0 AND 100),
  is_passed boolean,
  calculated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_exam_attempt_grades_student_published ON public.exam_attempt_grades(student_id, published_at);
CREATE INDEX IF NOT EXISTS idx_exam_attempt_grades_exam ON public.exam_attempt_grades(exam_id);
ALTER TABLE public.exam_attempt_grades ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.exam_attempt_grades FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.exam_attempt_grades TO authenticated;

DROP POLICY IF EXISTS "exam_attempt_grades_select_staff_or_published_student" ON public.exam_attempt_grades;
CREATE POLICY "exam_attempt_grades_select_staff_or_published_student" ON public.exam_attempt_grades FOR SELECT TO authenticated
USING (
  (SELECT public.is_teacher_or_admin())
  OR (
    student_id = (SELECT auth.uid())
    AND published_at IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.exam_attempts ea
      WHERE ea.id = exam_attempt_grades.attempt_id
        AND ea.student_id = (SELECT auth.uid())
        AND ea.status = 'dinilai'
    )
  )
);

INSERT INTO public.exam_attempt_grades (attempt_id, student_id, exam_id, auto_score, manual_score, max_possible_score, final_score, is_passed, calculated_at, published_at)
SELECT ea.id, ea.student_id, ea.exam_id, COALESCE(ea.auto_score,0), COALESCE(ea.manual_score,0), COALESCE(ea.max_possible_score,0),
  CASE WHEN ea.status='dinilai' AND ea.final_score IS NOT NULL THEN LEAST(100,GREATEST(0,ea.final_score)) ELSE NULL END,
  CASE WHEN ea.status='dinilai' AND ea.final_score IS NOT NULL THEN ea.is_passed ELSE NULL END,
  COALESCE(ea.updated_at,ea.submitted_at,ea.created_at,now()),
  CASE WHEN ea.status='dinilai' AND ea.final_score IS NOT NULL THEN COALESCE(ea.submitted_at,ea.updated_at,ea.created_at,now()) ELSE NULL END
FROM public.exam_attempts ea ON CONFLICT (attempt_id) DO NOTHING;

UPDATE public.exam_attempts SET auto_score=0, manual_score=0, max_possible_score=0, final_score=NULL, is_passed=NULL;

CREATE OR REPLACE FUNCTION public.recalculate_attempt_score(p_attempt_id uuid)
RETURNS public.exam_attempts LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_attempt public.exam_attempts;
  v_exam public.exams;
  v_auto numeric(8,2) := 0;
  v_manual numeric(8,2) := 0;
  v_max numeric(8,2) := 0;
  v_pending_manual integer := 0;
  v_final numeric(5,2) := NULL;
  v_status public.attempt_status;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Autentikasi diperlukan.'; END IF;
  SELECT * INTO v_attempt FROM public.exam_attempts WHERE id=p_attempt_id FOR UPDATE;
  IF v_attempt.id IS NULL THEN RAISE EXCEPTION 'Attempt ujian tidak ditemukan.'; END IF;
  IF v_attempt.student_id <> v_user_id AND NOT public.is_teacher_or_admin() THEN RAISE EXCEPTION 'Anda tidak memiliki akses untuk menghitung ulang nilai ujian ini.'; END IF;
  IF v_attempt.student_id = v_user_id AND v_attempt.status = 'dinilai' THEN RAISE EXCEPTION 'Nilai yang sudah dinilai hanya dapat dihitung ulang oleh guru atau Admin.'; END IF;
  SELECT * INTO v_exam FROM public.exams WHERE id=v_attempt.exam_id;
  SELECT
    COALESCE(SUM(CASE WHEN q.question_type NOT IN ('isian_singkat','uraian') THEN COALESCE(ea.score_awarded,0) ELSE 0 END),0),
    COALESCE(SUM(CASE WHEN q.question_type IN ('isian_singkat','uraian') THEN COALESCE(ea.score_awarded,0) ELSE 0 END),0),
    COALESCE(SUM(ea.max_points),0),
    COUNT(*) FILTER (WHERE q.question_type IN ('isian_singkat','uraian') AND ea.score_awarded IS NULL)
  INTO v_auto,v_manual,v_max,v_pending_manual
  FROM public.exam_answers ea JOIN public.questions q ON q.id=ea.question_id WHERE ea.attempt_id=p_attempt_id;
  IF v_attempt.status='berlangsung' THEN v_status:='berlangsung'; ELSIF v_pending_manual>0 THEN v_status:='dikumpulkan'; ELSE v_status:='dinilai'; END IF;
  IF v_status='dinilai' THEN
    IF v_max>0 THEN v_final:=LEAST(100,GREATEST(0,ROUND(((v_auto+v_manual)/v_max)*100.0,2))); ELSE v_final:=0; END IF;
  ELSE v_final:=NULL; END IF;
  INSERT INTO public.exam_attempt_grades (attempt_id,student_id,exam_id,auto_score,manual_score,max_possible_score,final_score,is_passed,calculated_at,published_at)
  VALUES (p_attempt_id,v_attempt.student_id,v_attempt.exam_id,v_auto,v_manual,v_max,v_final,CASE WHEN v_status='dinilai' THEN v_final>=v_exam.kkm ELSE NULL END,now(),NULL)
  ON CONFLICT (attempt_id) DO UPDATE SET student_id=EXCLUDED.student_id,exam_id=EXCLUDED.exam_id,auto_score=EXCLUDED.auto_score,manual_score=EXCLUDED.manual_score,max_possible_score=EXCLUDED.max_possible_score,final_score=EXCLUDED.final_score,is_passed=EXCLUDED.is_passed,calculated_at=now(),published_at=NULL;
  UPDATE public.exam_attempts SET auto_score=0,manual_score=0,max_possible_score=0,final_score=NULL,is_passed=NULL,status=v_status WHERE id=p_attempt_id RETURNING * INTO v_attempt;
  RETURN v_attempt;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.recalculate_attempt_score(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recalculate_attempt_score(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.publish_exam_attempt_result(p_attempt_id uuid)
RETURNS public.exam_attempt_grades LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_attempt public.exam_attempts;
  v_grade public.exam_attempt_grades;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_teacher_or_admin() THEN RAISE EXCEPTION 'Hanya guru atau Admin yang dapat mengirim nilai.'; END IF;
  SELECT * INTO v_attempt FROM public.exam_attempts WHERE id=p_attempt_id AND status='dinilai' FOR UPDATE;
  IF v_attempt.id IS NULL THEN RAISE EXCEPTION 'Nilai belum final. Selesaikan koreksi semua jawaban terlebih dahulu.'; END IF;
  UPDATE public.exam_attempt_grades SET published_at=COALESCE(published_at,now()) WHERE attempt_id=p_attempt_id AND student_id=v_attempt.student_id AND exam_id=v_attempt.exam_id AND final_score IS NOT NULL RETURNING * INTO v_grade;
  IF v_grade.attempt_id IS NULL THEN RAISE EXCEPTION 'Nilai akhir belum tersedia untuk dikirim.'; END IF;
  INSERT INTO public.audit_logs(actor_id,action,entity_type,entity_id,details_json)
  VALUES(v_user_id,'publish_exam_result','exam_attempt',p_attempt_id::text,jsonb_build_object('exam_id',v_grade.exam_id,'student_id',v_grade.student_id,'final_score',v_grade.final_score));
  RETURN v_grade;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.publish_exam_attempt_result(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_exam_attempt_result(uuid) TO authenticated;

DROP POLICY IF EXISTS "exams_select_policy" ON public.exams;
CREATE POLICY "exams_select_policy" ON public.exams FOR SELECT TO authenticated
USING (public.is_teacher_or_admin() OR (status IN ('aktif','selesai') AND (class_id IS NULL OR class_id=public.get_my_class_id())));
