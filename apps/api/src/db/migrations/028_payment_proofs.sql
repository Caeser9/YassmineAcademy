-- A screenshot or photo sent by the family to help the teacher confirm a payment.
-- The value is the random file name in the private payment-proofs directory.
ALTER TABLE payments ADD COLUMN proof_file TEXT CHECK (proof_file ~ '^[0-9a-f-]{36}\.(jpg|png|webp|pdf)$');
