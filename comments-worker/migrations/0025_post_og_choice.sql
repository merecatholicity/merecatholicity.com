-- post_og_choice (2026-12-10)
-- Persist the author's link-preview choice on public posts and comments:
--   NULL      : automatic resolution (pick highest-information card in body)
--   ''        : explicitly dismissed via × (display no social preview)
--   'http...' : canonical URL pinned from body at post/edit time
ALTER TABLE comments ADD COLUMN og_url TEXT;
ALTER TABLE wall_posts ADD COLUMN og_url TEXT;
ALTER TABLE wall_comments ADD COLUMN og_url TEXT;
