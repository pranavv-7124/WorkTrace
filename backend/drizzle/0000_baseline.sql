-- WorkTrace baseline (phase 1).
-- citext gives case-insensitive emails; pgcrypto is kept for digest() on uploaded files.
-- Tables arrive from phase 2 onward as separate, numbered migrations.
CREATE EXTENSION IF NOT EXISTS citext;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pgcrypto;
