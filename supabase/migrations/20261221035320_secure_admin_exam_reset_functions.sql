-- Keep SECURITY DEFINER reset logic in the non-exposed private schema.
ALTER FUNCTION public.admin_reset_exam_attempt(uuid) SET SCHEMA private;
ALTER FUNCTION public.admin_undo_exam_attempt_reset(uuid) SET SCHEMA private;
ALTER FUNCTION public.admin_list_recent_attempt_resets() SET SCHEMA private;

REVOKE EXECUTE ON FUNCTION private.admin_reset_exam_attempt(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION private.admin_undo_exam_attempt_reset(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION private.admin_list_recent_attempt_resets() FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated;
GRANT EXECUTE ON FUNCTION private.admin_reset_exam_attempt(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION private.admin_undo_exam_attempt_reset(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION private.admin_list_recent_attempt_resets() TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_reset_exam_attempt(p_attempt_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $function$
  SELECT private.admin_reset_exam_attempt(p_attempt_id);
$function$;

CREATE OR REPLACE FUNCTION public.admin_undo_exam_attempt_reset(p_reset_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $function$
  SELECT private.admin_undo_exam_attempt_reset(p_reset_id);
$function$;

CREATE OR REPLACE FUNCTION public.admin_list_recent_attempt_resets()
RETURNS TABLE (
  reset_id uuid,
  attempt_id uuid,
  reset_at timestamptz,
  student_name text,
  exam_title text,
  undo_available boolean
)
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $function$
  SELECT * FROM private.admin_list_recent_attempt_resets();
$function$;

REVOKE EXECUTE ON FUNCTION public.admin_reset_exam_attempt(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_undo_exam_attempt_reset(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_list_recent_attempt_resets() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reset_exam_attempt(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_undo_exam_attempt_reset(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_recent_attempt_resets() TO authenticated;
