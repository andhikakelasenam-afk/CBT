-- Private, recoverable snapshots for Admin-only exam-attempt resets.
CREATE TABLE private.exam_attempt_reset_backups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL REFERENCES public.exam_attempts(id) ON DELETE CASCADE,
  admin_id uuid NOT NULL REFERENCES public.profiles(id),
  reset_at timestamptz NOT NULL,
  reset_attempt_updated_at timestamptz NOT NULL,
  attempt_snapshot jsonb NOT NULL,
  answers_snapshot jsonb NOT NULL,
  state text NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'undone', 'superseded')),
  undone_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX exam_attempt_reset_one_pending_per_attempt
  ON private.exam_attempt_reset_backups(attempt_id)
  WHERE state = 'pending';

ALTER TABLE private.exam_attempt_reset_backups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.exam_attempt_reset_backups FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_list_recent_attempt_resets()
 RETURNS TABLE(reset_id uuid, attempt_id uuid, reset_at timestamp with time zone, student_name text, exam_title text, undo_available boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_admin_id uuid := auth.uid();
BEGIN
  IF v_admin_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = v_admin_id AND p.role = 'admin' AND p.is_active = true
  ) THEN
    RAISE EXCEPTION 'Hanya Admin aktif yang boleh melihat riwayat reset.';
  END IF;

  RETURN QUERY
  SELECT
    b.id,
    b.attempt_id,
    b.reset_at,
    p.full_name,
    e.title,
    (
      a.id IS NOT NULL
      AND a.updated_at = b.reset_attempt_updated_at
      AND NOT EXISTS (
        SELECT 1 FROM public.exam_answers ea
        WHERE ea.attempt_id = b.attempt_id
          AND (ea.saved_at > b.reset_at OR ea.answer_json IS NOT NULL OR ea.is_flagged = true)
      )
    ) AS undo_available
  FROM private.exam_attempt_reset_backups b
  JOIN public.exam_attempts a ON a.id = b.attempt_id
  JOIN public.profiles p ON p.id = a.student_id
  JOIN public.exams e ON e.id = a.exam_id
  WHERE b.state = 'pending'
  ORDER BY b.reset_at DESC
  LIMIT 20;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_reset_exam_attempt(p_attempt_id uuid)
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
    server_deadline_at = v_reset_at + make_interval(mins => v_exam.duration_minutes),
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

CREATE OR REPLACE FUNCTION public.admin_undo_exam_attempt_reset(p_reset_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_admin_id uuid := auth.uid();
  v_backup private.exam_attempt_reset_backups;
  v_attempt public.exam_attempts;
  v_previous_attempt public.exam_attempts;
  v_answer jsonb;
BEGIN
  IF v_admin_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = v_admin_id AND p.role = 'admin' AND p.is_active = true
  ) THEN
    RAISE EXCEPTION 'Hanya Admin aktif yang boleh melakukan Undo reset.';
  END IF;

  SELECT * INTO v_backup
  FROM private.exam_attempt_reset_backups b
  WHERE b.id = p_reset_id AND b.state = 'pending'
  FOR UPDATE;

  IF v_backup.id IS NULL THEN
    RAISE EXCEPTION 'Data Undo tidak ditemukan atau sudah tidak aktif.';
  END IF;

  SELECT * INTO v_attempt
  FROM public.exam_attempts
  WHERE id = v_backup.attempt_id
  FOR UPDATE;

  IF v_attempt.id IS NULL THEN
    RAISE EXCEPTION 'Percobaan ujian sudah tidak tersedia sehingga tidak dapat dipulihkan.';
  END IF;

  IF v_attempt.updated_at <> v_backup.reset_attempt_updated_at
     OR EXISTS (
       SELECT 1 FROM public.exam_answers ea
       WHERE ea.attempt_id = v_backup.attempt_id
         AND (ea.saved_at > v_backup.reset_at OR ea.answer_json IS NOT NULL OR ea.is_flagged = true)
     ) THEN
    RAISE EXCEPTION 'Undo dibatalkan karena siswa sudah mulai mengerjakan atau aktivitas ujian telah berubah. Jawaban baru siswa tidak akan ditimpa.';
  END IF;

  v_previous_attempt := jsonb_populate_record(
    NULL::public.exam_attempts,
    v_backup.attempt_snapshot
  );

  DELETE FROM public.exam_answers
  WHERE attempt_id = v_backup.attempt_id;

  FOR v_answer IN
    SELECT value FROM jsonb_array_elements(v_backup.answers_snapshot)
  LOOP
    INSERT INTO public.exam_answers
    SELECT (jsonb_populate_record(NULL::public.exam_answers, v_answer)).*;
  END LOOP;

  UPDATE public.exam_attempts
  SET
    exam_id = v_previous_attempt.exam_id,
    student_id = v_previous_attempt.student_id,
    started_at = v_previous_attempt.started_at,
    server_deadline_at = v_previous_attempt.server_deadline_at,
    submitted_at = v_previous_attempt.submitted_at,
    status = v_previous_attempt.status,
    question_order_json = v_previous_attempt.question_order_json,
    option_order_json = v_previous_attempt.option_order_json,
    auto_score = v_previous_attempt.auto_score,
    manual_score = v_previous_attempt.manual_score,
    max_possible_score = v_previous_attempt.max_possible_score,
    final_score = v_previous_attempt.final_score,
    is_passed = v_previous_attempt.is_passed,
    auto_submitted = v_previous_attempt.auto_submitted,
    tab_switch_count = v_previous_attempt.tab_switch_count
  WHERE id = v_backup.attempt_id;

  UPDATE private.exam_attempt_reset_backups
  SET state = 'undone', undone_at = now()
  WHERE id = p_reset_id;

  INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, details_json)
  VALUES (
    v_admin_id,
    'admin_undo_exam_attempt_reset',
    'exam_attempt',
    v_backup.attempt_id::text,
    jsonb_build_object('reset_id', p_reset_id)
  );

  RETURN jsonb_build_object(
    'reset_id', p_reset_id,
    'attempt_id', v_backup.attempt_id,
    'message', 'Reset berhasil dibatalkan. Jawaban dan nilai sebelum reset telah dipulihkan.'
  );
END;
$function$
;

REVOKE EXECUTE ON FUNCTION public.admin_reset_exam_attempt(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_undo_exam_attempt_reset(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_list_recent_attempt_resets() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reset_exam_attempt(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_undo_exam_attempt_reset(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_recent_attempt_resets() TO authenticated;
