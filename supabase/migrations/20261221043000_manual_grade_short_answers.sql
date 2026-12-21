-- Nilai otomatis hanya untuk soal objektif. Isian singkat dan uraian menunggu koreksi manual.
CREATE OR REPLACE FUNCTION public.recalculate_attempt_score(p_attempt_id uuid)
 RETURNS exam_attempts
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id UUID := auth.uid();
  v_attempt public.exam_attempts;
  v_exam public.exams;
  v_auto NUMERIC(6,2) := 0;
  v_manual NUMERIC(6,2) := 0;
  v_max NUMERIC(6,2) := 0;
  v_pending_manual INT := 0;
  v_final NUMERIC(5,2) := NULL;
  v_status public.attempt_status;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Autentikasi diperlukan.';
  END IF;

  SELECT * INTO v_attempt FROM public.exam_attempts WHERE id = p_attempt_id;
  IF v_attempt.id IS NULL THEN
    RAISE EXCEPTION 'Attempt ujian tidak ditemukan.';
  END IF;

  IF v_attempt.student_id <> v_user_id AND NOT public.is_teacher_or_admin() THEN
    RAISE EXCEPTION 'Anda tidak memiliki akses untuk menghitung ulang nilai ujian ini.';
  END IF;

  SELECT * INTO v_exam FROM public.exams WHERE id = v_attempt.exam_id;

  SELECT
    COALESCE(SUM(CASE WHEN q.question_type NOT IN ('isian_singkat', 'uraian') THEN COALESCE(ea.score_awarded, 0) ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN q.question_type IN ('isian_singkat', 'uraian') THEN COALESCE(ea.score_awarded, 0) ELSE 0 END), 0),
    COALESCE(SUM(ea.max_points), 0),
    COUNT(*) FILTER (WHERE q.question_type IN ('isian_singkat', 'uraian') AND ea.score_awarded IS NULL)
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
$function$
;

CREATE OR REPLACE FUNCTION public.submit_and_grade_attempt(p_attempt_id uuid, p_is_auto boolean DEFAULT false)
 RETURNS exam_attempts
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

  -- Nilai otomatis hanya untuk soal objektif; isian singkat dan uraian dikoreksi manual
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

    IF v_row.question_type IN ('isian_singkat', 'uraian') THEN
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
$function$
;

-- Recalculation is available only to authenticated students for their own attempts and teachers/admins.
REVOKE EXECUTE ON FUNCTION public.recalculate_attempt_score(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recalculate_attempt_score(uuid) TO authenticated;
