-- Persistent place enrichment cache to avoid repeated SerpApi / Google Places
-- lookups for popular destinations and landmarks.
CREATE TABLE IF NOT EXISTS public.places_cache (
  normalized_name TEXT NOT NULL,
  destination TEXT NOT NULL,
  title TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  place_id TEXT,
  rating NUMERIC,
  review_count INTEGER,
  address TEXT,
  photo_url TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (normalized_name, destination)
);

-- Fast batch lookup index when enriching a deck for a destination.
CREATE INDEX IF NOT EXISTS idx_places_cache_destination_name
  ON public.places_cache (destination, normalized_name);

CREATE INDEX IF NOT EXISTS idx_places_cache_updated_at
  ON public.places_cache (updated_at DESC);

ALTER TABLE public.places_cache ENABLE ROW LEVEL SECURITY;

-- Edge functions read/write via service-role key (which bypasses RLS).
-- Allow authenticated clients read-only access if needed.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'places_cache'
      AND policyname = 'places_cache_read_authenticated'
  ) THEN
    CREATE POLICY places_cache_read_authenticated
      ON public.places_cache
      FOR SELECT
      TO authenticated
      USING (true);
  END IF;
END $$;
