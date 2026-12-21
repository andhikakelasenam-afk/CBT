ALTER TABLE public.materials
  ADD COLUMN IF NOT EXISTS source_url TEXT,
  ADD COLUMN IF NOT EXISTS source_type TEXT NOT NULL DEFAULT 'upload';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'materials_source_type_check'
      AND conrelid = 'public.materials'::regclass
  ) THEN
    ALTER TABLE public.materials
      ADD CONSTRAINT materials_source_type_check
      CHECK (source_type IN ('upload', 'link'));
  END IF;
END $$;

COMMENT ON COLUMN public.materials.source_url IS
  'Source URL for an online learning material or shared Google Drive/Docs document.';
COMMENT ON COLUMN public.materials.source_type IS
  'Material storage type: uploaded PDF file or external online link.';
