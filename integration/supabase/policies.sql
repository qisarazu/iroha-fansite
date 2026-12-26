-- SQL for the isolated local integration stack. Uses the production policy
-- snapshot plus an administrator SELECT policy for activity-thumbnail.
-- __TEST_ADMIN_UUID__ is replaced with a newly created local Auth user's ID.
-- Never apply this file to production.
BEGIN;

ALTER TABLE public."Activity" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Playlist" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PlaylistItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."SingingStream" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Song" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Video" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."_prisma_migrations" ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."Activity", public."Playlist", public."PlaylistItem",
  public."SingingStream", public."Song", public."Video", public."_prisma_migrations" TO anon, authenticated;

DROP POLICY IF EXISTS "Enable access to all users" ON public."SingingStream";
DROP POLICY IF EXISTS "Enable access to all users" ON public."Song";
DROP POLICY IF EXISTS "Enable access to all users" ON public."Video";
CREATE POLICY "Enable access to all users" ON public."SingingStream" FOR SELECT TO public USING (true);
CREATE POLICY "Enable access to all users" ON public."Song" FOR SELECT TO public USING (true);
CREATE POLICY "Enable access to all users" ON public."Video" FOR SELECT TO public USING (true);

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('activity-thumbnail', 'activity-thumbnail', true, NULL, ARRAY['image/webp']),
       ('information-thumbnail', 'information-thumbnail', true, NULL, ARRAY['image/*'])
ON CONFLICT (id) DO UPDATE SET public = EXCLUDED.public, file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;
GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects, storage.buckets TO anon, authenticated;

-- Remove policies from the previous test-only hardening experiment.
DROP POLICY IF EXISTS "integration_activity_thumbnail_admin_select" ON storage.objects;
DROP POLICY IF EXISTS "integration_activity_thumbnail_admin_insert" ON storage.objects;
DROP POLICY IF EXISTS "integration_activity_thumbnail_admin_update" ON storage.objects;
DROP POLICY IF EXISTS "integration_activity_thumbnail_admin_delete" ON storage.objects;
DROP POLICY IF EXISTS "admin 1ka2ege_0" ON storage.objects;
DROP POLICY IF EXISTS "admin 1ka2ege_1" ON storage.objects;
DROP POLICY IF EXISTS "admin 1ka2ege_2" ON storage.objects;
CREATE POLICY "admin 1ka2ege_0" ON storage.objects FOR INSERT TO public
  WITH CHECK (bucket_id = 'activity-thumbnail' AND (auth.uid())::text = '__TEST_ADMIN_UUID__');
CREATE POLICY "admin 1ka2ege_1" ON storage.objects FOR UPDATE TO public
  USING (bucket_id = 'activity-thumbnail' AND (auth.uid())::text = '__TEST_ADMIN_UUID__');
CREATE POLICY "admin 1ka2ege_2" ON storage.objects FOR DELETE TO public
  USING (bucket_id = 'activity-thumbnail' AND (auth.uid())::text = '__TEST_ADMIN_UUID__');
CREATE POLICY "integration_activity_thumbnail_admin_select" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'activity-thumbnail' AND (auth.uid())::text = '__TEST_ADMIN_UUID__');
COMMIT;
