-- Permit staff to update only the publication timestamp, never the calculated score.
GRANT UPDATE (published_at) ON public.exam_attempt_grades TO authenticated;

DROP POLICY IF EXISTS "exam_attempt_grades_update_staff_publish" ON public.exam_attempt_grades;
CREATE POLICY "exam_attempt_grades_update_staff_publish"
  ON public.exam_attempt_grades
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = (SELECT auth.uid())
        AND p.role IN ('admin', 'guru')
        AND p.is_active = true
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = (SELECT auth.uid())
        AND p.role IN ('admin', 'guru')
        AND p.is_active = true
    )
  );

-- SECURITY INVOKER plus narrow column grants and RLS keep publication restricted.
CREATE OR REPLACE FUNCTION public.publish_exam_attempt_result(p_attempt_id uuid)
RETURNS public.exam_attempt_grades
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_attempt public.exam_attempts;
  v_grade public.exam_attempt_grades;
BEGIN
  IF v_user_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = v_user_id
      AND p.role IN ('admin', 'guru')
      AND p.is_active = true
  ) THEN
    RAISE EXCEPTION 'Hanya guru atau Admin yang dapat mengirim nilai.';
  END IF;

  SELECT *
  INTO v_attempt
  FROM public.exam_attempts
  WHERE id = p_attempt_id AND status = 'dinilai'
  FOR UPDATE;

  IF v_attempt.id IS NULL THEN
    RAISE EXCEPTION 'Nilai belum final. Selesaikan koreksi semua jawaban terlebih dahulu.';
  END IF;

  UPDATE public.exam_attempt_grades
  SET published_at = COALESCE(published_at, now())
  WHERE attempt_id = p_attempt_id
    AND student_id = v_attempt.student_id
    AND exam_id = v_attempt.exam_id
    AND final_score IS NOT NULL
  RETURNING * INTO v_grade;

  IF v_grade.attempt_id IS NULL THEN
    RAISE EXCEPTION 'Nilai akhir belum tersedia untuk dikirim.';
  END IF;

  INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, details_json)
  VALUES (
    v_user_id,
    'publish_exam_result',
    'exam_attempt',
    p_attempt_id::text,
    jsonb_build_object('exam_id', v_grade.exam_id, 'student_id', v_grade.student_id, 'final_score', v_grade.final_score)
  );

  RETURN v_grade;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.publish_exam_attempt_result(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_exam_attempt_result(uuid) TO authenticated;
