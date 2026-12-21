CREATE OR REPLACE FUNCTION private.admin_delete_exam_attempt_reset(p_reset_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_admin_id uuid := auth.uid();
  v_backup private.exam_attempt_reset_backups;
BEGIN
  IF v_admin_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = v_admin_id
      AND p.role = 'admin'
      AND p.is_active = true
  ) THEN
    RAISE EXCEPTION 'Hanya Admin aktif yang boleh menghapus cadangan reset.';
  END IF;

  SELECT *
  INTO v_backup
  FROM private.exam_attempt_reset_backups b
  WHERE b.id = p_reset_id
    AND b.state = 'pending'
  FOR UPDATE;

  IF v_backup.id IS NULL THEN
    RAISE EXCEPTION 'Cadangan reset tidak ditemukan atau sudah tidak aktif.';
  END IF;

  IF v_backup.reset_at > clock_timestamp() - interval '1 minute' THEN
    RAISE EXCEPTION 'Cadangan reset baru dapat dihapus setelah 1 menit.';
  END IF;

  DELETE FROM private.exam_attempt_reset_backups
  WHERE id = p_reset_id
    AND state = 'pending';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cadangan reset sudah berubah dan tidak dapat dihapus.';
  END IF;

  INSERT INTO public.audit_logs (
    actor_id,
    action,
    entity_type,
    entity_id,
    details_json
  )
  VALUES (
    v_admin_id,
    'admin_delete_exam_attempt_reset',
    'exam_attempt',
    v_backup.attempt_id::text,
    jsonb_build_object(
      'reset_id', p_reset_id,
      'reset_at', v_backup.reset_at,
      'backup_permanently_deleted', true
    )
  );

  RETURN jsonb_build_object(
    'reset_id', p_reset_id,
    'attempt_id', v_backup.attempt_id,
    'message', 'Cadangan Undo berhasil dihapus permanen. Data ujian yang sedang berlangsung tidak berubah.'
  );
END;
$function$;

REVOKE EXECUTE ON FUNCTION private.admin_delete_exam_attempt_reset(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.admin_delete_exam_attempt_reset(uuid)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_delete_exam_attempt_reset(p_reset_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $function$
  SELECT private.admin_delete_exam_attempt_reset(p_reset_id);
$function$;

REVOKE EXECUTE ON FUNCTION public.admin_delete_exam_attempt_reset(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_exam_attempt_reset(uuid)
  TO authenticated;