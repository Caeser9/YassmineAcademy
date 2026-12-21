-- When a parent agreed to the account of a student under 18 (organic law 2004-63, article 28).
-- NULL for adults, and for minors registered before this question existed.
ALTER TABLE users ADD COLUMN parent_consent_at TIMESTAMPTZ;
