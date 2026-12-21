CREATE OR REPLACE FUNCTION private.admin_reset_exam_attempt(p_attempt_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_admin_id uuid := auth.uid();
  v_attempt public.exam_attempts;
  v_exam public.exams;
  v_pending private.exam_attempt_reset_backups;
  v_attempt_snapshot jsonb;
  v_answers_snapshot jsonb;
  v_reset_id uuid;
  v_reset_at timestamptz := clock_timestamp();
  v_reset_updated_at timestamptz;
BEGIN
  IF v_admin_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = v_admin_id AND p.role = 'admin' AND p.is_active = true
  ) THEN
    RAISE EXCEPTION 'Hanya Admin aktif yang boleh mereset ujian.';
  END IF;

  SELECT * INTO v_attempt
  FROM public.exam_attempts
  WHERE id = p_attempt_id
  FOR UPDATE;

  IF v_attempt.id IS NULL THEN
    RAISE EXCEPTION 'Data ujian siswa tidak ditemukan.';
  END IF;

  IF v_attempt.status NOT IN ('dikumpulkan', 'dinilai') THEN
    RAISE EXCEPTION 'Hanya ujian yang sudah dikumpulkan atau dinilai yang dapat direset.';
  END IF;

  SELECT * INTO v_exam
  FROM public.exams
  WHERE id = v_attempt.exam_id;

  IF v_exam.id IS NULL OR v_exam.status <> 'aktif'
     OR (v_exam.scheduled_start IS NOT NULL AND now() < v_exam.scheduled_start)
     OR (v_exam.scheduled_end IS NOT NULL AND now() > v_exam.scheduled_end) THEN
    RAISE EXCEPTION 'Paket ujian harus aktif dan jadwalnya sedang berlangsung sebelum reset. Aktifkan kembali paket dan atur jadwalnya terlebih dahulu.';
  END IF;

  SELECT * INTO v_pending
  FROM private.exam_attempt_reset_backups b
  WHERE b.attempt_id = p_attempt_id AND b.state = 'pending'
  FOR UPDATE;

  IF v_pending.id IS NOT NULL THEN
    IF v_attempt.updated_at = v_pending.reset_attempt_updated_at
       AND NOT EXISTS (
         SELECT 1 FROM public.exam_answers ea
         WHERE ea.attempt_id = p_attempt_id
           AND (ea.saved_at > v_pending.reset_at OR ea.answer_json IS NOT NULL OR ea.is_flagged = true)
       ) THEN
      RAISE EXCEPTION 'Reset sebelumnya masih bisa di-Undo. Gunakan Undo terlebih dahulu sebelum mereset ulang.';
    END IF;

    UPDATE private.exam_attempt_reset_backups
    SET state = 'superseded'
    WHERE id = v_pending.id AND state = 'pending';
  END IF;

  PERFORM 1
  FROM public.exam_answers ea
  WHERE ea.attempt_id = p_attempt_id
  FOR UPDATE;

  v_attempt_snapshot := to_jsonb(v_attempt);

  SELECT COALESCE(jsonb_agg(to_jsonb(ea) ORDER BY ea.id), '[]'::jsonb)
  INTO v_answers_snapshot
  FROM public.exam_answers ea
  WHERE ea.attempt_id = p_attempt_id;

  UPDATE public.exam_attempts
  SET
    started_at = v_reset_at,
    server_deadline_at = LEAST(
      v_reset_at + make_interval(mins => v_exam.duration_minutes),
      COALESCE(v_exam.scheduled_end, 'infinity'::timestamptz)
    ),
    submitted_at = NULL,
    status = 'berlangsung',
    auto_score = 0,
    manual_score = 0,
    final_score = NULL,
    is_passed = NULL,
    auto_submitted = false,
    tab_switch_count = 0
  WHERE id = p_attempt_id
  RETURNING updated_at INTO v_reset_updated_at;

  UPDATE public.exam_answers
  SET
    answer_json = NULL,
    is_flagged = false,
    is_correct = NULL,
    score_awarded = NULL,
    teacher_feedback = NULL,
    graded_by = NULL,
    graded_at = NULL,
    saved_at = v_reset_at
  WHERE attempt_id = p_attempt_id;

  INSERT INTO private.exam_attempt_reset_backups (
    attempt_id, admin_id, reset_at, reset_attempt_updated_at,
    attempt_snapshot, answers_snapshot
  )
  VALUES (
    p_attempt_id, v_admin_id, v_reset_at, v_reset_updated_at,
    v_attempt_snapshot, v_answers_snapshot
  )
  RETURNING id INTO v_reset_id;

  INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, details_json)
  VALUES (
    v_admin_id,
    'admin_reset_exam_attempt',
    'exam_attempt',
    p_attempt_id::text,
    jsonb_build_object('reset_id', v_reset_id, 'student_id', v_attempt.student_id, 'exam_id', v_attempt.exam_id)
  );

  RETURN jsonb_build_object(
    'reset_id', v_reset_id,
    'attempt_id', p_attempt_id,
    'reset_at', v_reset_at,
    'message', 'Ujian berhasil direset. Siswa dapat mengerjakan ulang selama paket ujian tetap aktif dan jadwalnya berlaku.'
  );
END;
$function$
;
