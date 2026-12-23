-- A profile photo per user, set by the user on the My profile page. The image is in the file store; the row keeps where,
-- its type and size, and when it last changed (the page asks for the photo again only after a change).
-- The audit trigger on auth.users records every change of these columns like any other.
BEGIN;

ALTER TABLE auth.users
  ADD COLUMN photo_key text,
  ADD COLUMN photo_mime text,
  ADD COLUMN photo_size integer,
  ADD COLUMN photo_updated_at timestamp with time zone,
  ADD CONSTRAINT users_photo_check CHECK (
    (photo_key IS NULL AND photo_mime IS NULL AND photo_size IS NULL)
    OR (photo_key ~ '^profile/[0-9]+/[0-9a-f-]{36}\.(jpg|png|webp)$'
        AND photo_mime IN ('image/jpeg', 'image/png', 'image/webp')
        AND photo_size BETWEEN 1 AND 2097152
        AND photo_updated_at IS NOT NULL));

COMMENT ON COLUMN auth.users.photo_key IS 'The profile photo in the file store (profile/<user_id>/<uuid>.<ext>); NULL = no photo.';

COMMIT;
