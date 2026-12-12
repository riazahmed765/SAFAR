ALTER TABLE users ALTER COLUMN phone DROP NOT NULL;
ALTER TABLE users ADD COLUMN email varchar(254), ADD COLUMN "supabaseUserId" uuid;
CREATE UNIQUE INDEX users_email_key ON users(email);
CREATE UNIQUE INDEX "users_supabaseUserId_key" ON users("supabaseUserId");
ALTER TABLE users ADD CONSTRAINT user_has_identity CHECK (phone IS NOT NULL OR (email IS NOT NULL AND "supabaseUserId" IS NOT NULL));
ALTER TABLE auth_sessions ADD COLUMN "providerAccessEncrypted" text, ADD COLUMN "providerRefreshEncrypted" text, ADD COLUMN "providerExpiresAt" timestamptz(3);
