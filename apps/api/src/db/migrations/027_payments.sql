-- Payments made by hand: the family declares, the teacher confirms, the sessions are added.
-- See docs/plans/0003-services-et-paiements.md.

-- How families can pay. The details (account number, phone…) are written by the teacher.
CREATE TABLE payment_methods (
  kind TEXT PRIMARY KEY CHECK (kind IN ('cash', 'postal_order', 'bank_transfer', 'd17', 'flouci')),
  details TEXT NOT NULL DEFAULT '' CHECK (char_length(details) <= 1000),
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  CONSTRAINT payment_methods_details CHECK (NOT enabled OR kind = 'cash' OR char_length(btrim(details)) > 0)
);
INSERT INTO payment_methods (kind, enabled) VALUES ('cash', TRUE), ('postal_order', FALSE), ('bank_transfer', FALSE), ('d17', FALSE), ('flouci', FALSE);

CREATE SEQUENCE payment_receipts;

CREATE TABLE payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  -- What the sessions are for, like credit_entries.
  service_id UUID REFERENCES services(id) ON DELETE RESTRICT,
  school_stage school_stage,
  format class_format NOT NULL,
  sessions SMALLINT NOT NULL CHECK (sessions BETWEEN 1 AND 100),
  amount_millimes INTEGER NOT NULL CHECK (amount_millimes BETWEEN 1 AND 10000000),
  method TEXT NOT NULL REFERENCES payment_methods(kind),
  reference TEXT CHECK (char_length(reference) BETWEEN 1 AND 120),
  paid_on DATE NOT NULL,
  declared_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  -- Sent by the form, so a repeated click creates one payment.
  request_id UUID NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'declined', 'withdrawn', 'cancelled')),
  -- Why the teacher declined it, or cancelled it after confirming.
  reason TEXT CHECK (char_length(reason) BETWEEN 1 AND 300),
  receipt_number INTEGER UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  confirmed_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  CONSTRAINT payments_target CHECK (
    (service_id IS NOT NULL AND school_stage IS NULL)
    OR (service_id IS NULL AND school_stage IS NOT NULL AND format = 'group')
  ),
  CONSTRAINT payments_receipt CHECK ((status IN ('confirmed', 'cancelled')) = (receipt_number IS NOT NULL AND confirmed_at IS NOT NULL))
);
CREATE INDEX payments_student_idx ON payments (student_id, created_at DESC);
CREATE INDEX payments_pending_idx ON payments (created_at) WHERE status = 'pending';

ALTER TABLE credit_entries
  ADD COLUMN payment_id UUID REFERENCES payments(id) ON DELETE RESTRICT,
  DROP CONSTRAINT credit_entries_kind_check,
  DROP CONSTRAINT credit_entries_source,
  ADD CONSTRAINT credit_entries_kind_check CHECK (kind IN ('manual', 'session', 'payment')),
  ADD CONSTRAINT credit_entries_source CHECK ((kind = 'session') = (lesson_id IS NOT NULL) AND (kind = 'payment') = (payment_id IS NOT NULL));
-- At most one addition and one removal per payment.
CREATE UNIQUE INDEX credit_entries_payment_once ON credit_entries (payment_id, (delta > 0)) WHERE payment_id IS NOT NULL;
