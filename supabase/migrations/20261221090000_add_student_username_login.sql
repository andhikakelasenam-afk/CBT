-- Student accounts use a school-issued username and NISN as a temporary initial password.
-- The Auth email alias is internal only and is never displayed to students.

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
