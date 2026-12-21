-- Student accounts use a school-issued username and NISN as a temporary initial password.
-- The Auth email alias is internal only and is never shown to students.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS username TEXT,
  ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_username_format_check
  CHECK (
    username IS NULL
    OR username ~ '^[a-z0-9][a-z0-9._-]{2,31}$'
  );

CREATE UNIQUE INDEX IF NOT EXISTS profiles_username_lower_unique
  ON public.profiles (lower(username))
  WHERE username IS NOT NULL;

COMMENT ON COLUMN public.profiles.username IS
  'School-issued login code for student accounts; normalized to lowercase.';
COMMENT ON COLUMN public.profiles.must_change_password IS
  'True for student accounts until the initial NISN password is replaced.';

-- Only an actual Auth password change clears the first-login requirement.
-- This prevents a student from clearing the flag by directly editing their profile.
CREATE OR REPLACE FUNCTION public.clear_student_first_login_flag_on_password_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.profiles
  SET must_change_password = false,
      updated_at = now()
  WHERE id = NEW.id
    AND must_change_password = true;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.clear_student_first_login_flag_on_password_change()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS auth_user_password_change_clears_student_flag ON auth.users;
CREATE TRIGGER auth_user_password_change_clears_student_flag
  AFTER UPDATE OF encrypted_password ON auth.users
  FOR EACH ROW
  WHEN (OLD.encrypted_password IS DISTINCT FROM NEW.encrypted_password)
  EXECUTE FUNCTION public.clear_student_first_login_flag_on_password_change();
