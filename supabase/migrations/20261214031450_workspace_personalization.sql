BEGIN;

CREATE TABLE public.profile_appearance (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  theme text CHECK (theme IN ('rejoyce', 'ocean', 'lavender', 'midnight', 'rejoyce-dark')),
  accent text NOT NULL DEFAULT 'default' CHECK (accent IN ('default', 'mint', 'lavender', 'teal', 'sage', 'sky'))
);

ALTER TABLE public.profile_appearance ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.profile_appearance FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.profile_appearance TO authenticated;

CREATE POLICY manage_own_appearance ON public.profile_appearance
  FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT public.current_organization_id()) IS NOT NULL)
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.current_organization_id()) IS NOT NULL);

-- These are small, re-encoded thumbnails with no public URL. A single row
-- allows replacements and removals without coordinating two services.
CREATE TABLE public.profile_photos (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  image_data text NOT NULL CHECK (
    octet_length(image_data) <= 70000
    AND image_data ~ '^data:image/jpeg;base64,/9j/[A-Za-z0-9+/]+={0,2}$'
  )
);

ALTER TABLE public.profile_photos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.profile_photos FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.profile_photos TO authenticated;

CREATE POLICY manage_own_profile_photo ON public.profile_photos
  FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT public.current_organization_id()) IS NOT NULL)
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.current_organization_id()) IS NOT NULL);

COMMIT;
