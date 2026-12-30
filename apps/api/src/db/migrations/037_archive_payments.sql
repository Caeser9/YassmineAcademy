-- Keep receipts and credit history when a teacher removes a payment from their list.
ALTER TABLE payments ADD COLUMN teacher_archived_at TIMESTAMPTZ;
