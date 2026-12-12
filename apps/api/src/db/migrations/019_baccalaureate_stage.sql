-- A fourth school level with its own price. Kept in its own migration: PostgreSQL cannot use a
-- new enum value in the transaction that adds it.
ALTER TYPE school_stage ADD VALUE IF NOT EXISTS 'baccalaureate';
