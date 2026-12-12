-- English course services and session prices. See docs/plans/0003-services-et-paiements.md.
-- School support has no service: its price depends on the school level.

CREATE TABLE services (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 80),
  description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 1000),
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX services_active_name ON services (lower(btrim(name))) WHERE archived_at IS NULL;

-- Append-only: the row with the highest id is the current price, older rows are the history.
-- Amounts are in millimes (1 DT = 1000). A NULL amount means the format is no longer offered.
CREATE TABLE session_prices (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  service_id UUID REFERENCES services(id) ON DELETE RESTRICT,
  school_stage school_stage,
  format class_format NOT NULL,
  amount_millimes INTEGER CHECK (amount_millimes BETWEEN 1 AND 10000000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT session_prices_target CHECK (
    (service_id IS NOT NULL AND school_stage IS NULL)
    OR (service_id IS NULL AND school_stage IS NOT NULL AND format = 'group' AND amount_millimes IS NOT NULL)
  )
);
CREATE INDEX session_prices_service_idx ON session_prices (service_id, format, id DESC) WHERE service_id IS NOT NULL;
CREATE INDEX session_prices_stage_idx ON session_prices (school_stage, id DESC) WHERE school_stage IS NOT NULL;

CREATE FUNCTION session_prices_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'session prices are append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER session_prices_append_only BEFORE UPDATE OR DELETE ON session_prices
  FOR EACH ROW EXECUTE FUNCTION session_prices_append_only();

INSERT INTO session_prices (school_stage, format, amount_millimes) VALUES
  ('primary', 'group', 20000), ('middle', 'group', 22000), ('secondary', 'group', 25000), ('baccalaureate', 'group', 30000);

-- created_at gives the display order.
INSERT INTO services (name, description, created_at) VALUES
  ('General English', E'Grammar and vocabulary\nReading and writing\nListening comprehension\nAll proficiency levels', now()),
  ('Speaking Club', E'Everyday conversations\nPronunciation\nFluency and confidence\nDiscussion sessions', now() + interval '1 millisecond'),
  ('Exam Preparation', E'IELTS / TOEFL preparation\nMock tests and feedback', now() + interval '2 milliseconds'),
  ('Professional English', E'English for work\nJob interviews\nBusiness communication\nPresentations and public speaking', now() + interval '3 milliseconds');

INSERT INTO session_prices (service_id, format, amount_millimes)
SELECT services.id, price.format::class_format, price.amount
FROM (VALUES
  ('General English', 'individual', 40000), ('General English', 'group', 30000),
  ('Speaking Club', 'individual', 40000), ('Speaking Club', 'group', 30000),
  ('Exam Preparation', 'individual', 45000), ('Exam Preparation', 'group', 35000),
  ('Professional English', 'individual', 45000), ('Professional English', 'group', 35000)
) AS price (name, format, amount)
JOIN services ON services.name = price.name;
