ALTER TABLE payment_methods DROP CONSTRAINT payment_methods_kind_check;
ALTER TABLE payment_methods ADD CONSTRAINT payment_methods_kind_check
  CHECK (kind IN ('cash', 'postal_order', 'bank_transfer', 'd17', 'flouci', 'wafa_cash'));
INSERT INTO payment_methods (kind, enabled) VALUES ('wafa_cash', FALSE);
