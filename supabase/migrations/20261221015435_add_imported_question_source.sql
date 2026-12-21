ALTER TABLE public.questions
  DROP CONSTRAINT IF EXISTS questions_source_check;

ALTER TABLE public.questions
  ADD CONSTRAINT questions_source_check
  CHECK (source IN ('manual', 'ai_gemini', 'imported'));
