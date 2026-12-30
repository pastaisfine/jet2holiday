-- Complete idempotent schema for jet2holiday (safe to re-run on existing DBs).

-- 1. Extend public.profiles with jet2holiday columns
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS avatar_url text,
  ADD COLUMN IF NOT EXISTS avatar_color text DEFAULT '#F19A6A',
  ADD COLUMN IF NOT EXISTS preferences jsonb DEFAULT '{}'::jsonb;

-- 2. Core trips & membership
CREATE TABLE IF NOT EXISTS public.trips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  destination text NOT NULL,
  start_date timestamptz,
  end_date timestamptz,
  leader_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  status text DEFAULT 'swiping',
  cards jsonb,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.trip_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id uuid NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member',
  joined_at timestamptz DEFAULT now(),
  UNIQUE (trip_id, user_id)
);

-- 3. Curated swipe decks & cards
CREATE TABLE IF NOT EXISTS public.curated_decks (
  id text PRIMARY KEY,
  destination text NOT NULL,
  destination_key text,
  status text NOT NULL DEFAULT 'generating',
  target_count integer DEFAULT 20,
  card_count integer DEFAULT 0,
  error_message text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.trip_deck_links (
  trip_id uuid NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  deck_id text NOT NULL REFERENCES public.curated_decks(id) ON DELETE CASCADE,
  linked_at timestamptz DEFAULT now(),
  PRIMARY KEY (trip_id, deck_id)
);

CREATE TABLE IF NOT EXISTS public.trip_cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deck_id text NOT NULL REFERENCES public.curated_decks(id) ON DELETE CASCADE,
  position integer NOT NULL DEFAULT 0,
  place_id text,
  name text NOT NULL,
  category text DEFAULT 'culture',
  description text,
  address_or_area text,
  latitude double precision,
  longitude double precision,
  rating double precision,
  review_count integer,
  estimated_duration_min integer,
  thumbnail_url text,
  img_storage_path text,
  source text DEFAULT 'generated',
  created_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_trip_cards_deck_pos ON public.trip_cards (deck_id, position);

-- 4. Swipes & Preference Summaries
CREATE TABLE IF NOT EXISTS public.swipes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id uuid REFERENCES public.trips(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  card_id text NOT NULL,
  card_name text,
  category text,
  destination text,
  direction text NOT NULL,
  swiped_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_swipes_trip_user ON public.swipes (trip_id, user_id);

CREATE TABLE IF NOT EXISTS public.preference_summaries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id uuid REFERENCES public.trips(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  destination text,
  style_name text,
  tagline text,
  pace text,
  budget_preference text,
  dining_preference text,
  interests jsonb DEFAULT '[]'::jsonb,
  dislikes jsonb DEFAULT '[]'::jsonb,
  priorities jsonb DEFAULT '[]'::jsonb,
  reasoning_insights jsonb DEFAULT '[]'::jsonb,
  swipe_count integer DEFAULT 0,
  category_tally jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pref_summaries_trip_user ON public.preference_summaries (trip_id, user_id);

-- 5. Group Plans, Day Votes & Post-Confirm Suggestions
CREATE TABLE IF NOT EXISTS public.trip_plans (
  trip_id uuid PRIMARY KEY REFERENCES public.trips(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'generating',
  group_profile jsonb,
  candidate_plan jsonb,
  validated_plan jsonb,
  confirmed_at timestamptz,
  confirmed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  rebuild_count integer DEFAULT 0,
  error_message text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.trip_day_votes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id uuid NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  day_index integer NOT NULL,
  vote text NOT NULL,
  reason text,
  updated_at timestamptz DEFAULT now(),
  UNIQUE (trip_id, user_id, day_index)
);

CREATE TABLE IF NOT EXISTS public.plan_suggestions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id uuid NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  day_index integer NOT NULL,
  type text NOT NULL,
  payload jsonb DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending',
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.plan_suggestion_votes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  suggestion_id uuid NOT NULL REFERENCES public.plan_suggestions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  vote text NOT NULL,
  created_at timestamptz DEFAULT now(),
  UNIQUE (suggestion_id, user_id)
);

-- 6. Shared Tasks Board (exact FK names used by PostgREST embeds in app/services/tasks.js)
CREATE TABLE IF NOT EXISTS public.trip_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id uuid NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  title text NOT NULL,
  description text DEFAULT '',
  status text NOT NULL DEFAULT 'open',
  created_by uuid,
  assigned_to uuid,
  assigned_by uuid,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  CONSTRAINT trip_tasks_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL,
  CONSTRAINT trip_tasks_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES public.profiles(id) ON DELETE SET NULL,
  CONSTRAINT trip_tasks_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES public.profiles(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_trip_tasks_trip ON public.trip_tasks (trip_id);

-- 7. RPC for resetting user swipes (called from app/pages/profile.vue)
CREATE OR REPLACE FUNCTION public.reset_user_swipes(p_trip_id uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  IF p_trip_id IS NOT NULL THEN
    DELETE FROM public.swipes WHERE user_id = auth.uid() AND trip_id = p_trip_id;
    DELETE FROM public.preference_summaries WHERE user_id = auth.uid() AND trip_id = p_trip_id;
  ELSE
    DELETE FROM public.swipes WHERE user_id = auth.uid();
    DELETE FROM public.preference_summaries WHERE user_id = auth.uid();
  END IF;
END;
$$;

-- 8. Storage bucket for upgraded trip card photos
INSERT INTO storage.buckets (id, name, public)
VALUES ('trip-photos', 'trip-photos', true)
ON CONFLICT (id) DO NOTHING;

-- 9. Enable RLS with authenticated access policies
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'trips', 'trip_members', 'curated_decks', 'trip_deck_links', 'trip_cards',
    'swipes', 'preference_summaries', 'trip_plans', 'trip_day_votes',
    'plan_suggestions', 'plan_suggestion_votes', 'trip_tasks'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', t);
    EXECUTE format('DROP POLICY IF EXISTS "authenticated_all_%s" ON public.%I;', t, t);
    EXECUTE format(
      'CREATE POLICY "authenticated_all_%s" ON public.%I FOR ALL TO authenticated USING (true) WITH CHECK (true);',
      t, t
    );
  END LOOP;
END $$;

-- 10. Add tables to supabase_realtime publication (ignore if already present)
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'trips', 'trip_members', 'curated_decks', 'trip_cards',
    'swipes', 'preference_summaries', 'trip_plans', 'trip_day_votes',
    'plan_suggestions', 'plan_suggestion_votes', 'trip_tasks'
  ]
  LOOP
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I;', t);
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    END;
  END LOOP;
END $$;
