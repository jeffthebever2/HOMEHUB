-- Family notes board for the Tools page and dashboard.
-- Run once in the Supabase SQL editor. Until it runs, HomeHub keeps
-- notes on each device only.

CREATE TABLE IF NOT EXISTS public.household_notes (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  body         text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 500),
  color        text NOT NULL DEFAULT 'blue' CHECK (color IN ('blue','green','yellow','red','purple')),
  author       text CHECK (author IS NULL OR char_length(author) <= 80),
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS household_notes_household_created_idx
  ON public.household_notes (household_id, created_at DESC);

ALTER TABLE public.household_notes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "household_notes_select" ON public.household_notes;
CREATE POLICY "household_notes_select" ON public.household_notes
  FOR SELECT
  USING (household_id IN (
    SELECT hm.household_id FROM public.household_members hm
    WHERE hm.email = ((SELECT auth.jwt()) ->> 'email')
  ));

DROP POLICY IF EXISTS "household_notes_insert" ON public.household_notes;
CREATE POLICY "household_notes_insert" ON public.household_notes
  FOR INSERT
  WITH CHECK (household_id IN (
    SELECT hm.household_id FROM public.household_members hm
    WHERE hm.email = ((SELECT auth.jwt()) ->> 'email')
  ));

DROP POLICY IF EXISTS "household_notes_delete" ON public.household_notes;
CREATE POLICY "household_notes_delete" ON public.household_notes
  FOR DELETE
  USING (household_id IN (
    SELECT hm.household_id FROM public.household_members hm
    WHERE hm.email = ((SELECT auth.jwt()) ->> 'email')
  ));
