-- Sign-up stores emails lowercase and login lowercases what is typed, so lookups can be exact and use the
-- unique index. Older rows may still have capitals: lower them, except the rare address that exists in
-- two letter cases, which would break the unique index (those keep their spelling).
UPDATE "User" u
SET "email" = lower(u."email")
WHERE u."email" <> lower(u."email")
  AND (SELECT count(*) FROM "User" o WHERE lower(o."email") = lower(u."email")) = 1;
