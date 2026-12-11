-- C8: erasure (spec R-3-9) and receipt key rotation. Consent and suppression rows stay, with
-- their evidence cleared, so an erased person who opted out is still never contacted.

ALTER TABLE cta.inbound_receipt ADD COLUMN erased_at timestamptz;

ALTER TABLE cta.message_attempt DROP CONSTRAINT message_attempt_recipient_check;
ALTER TABLE cta.message_attempt ADD CONSTRAINT message_attempt_recipient_check
  CHECK (recipient ~ '^\+[0-9]{8,15}$' OR recipient ~ '^erased:[0-9a-f]{16}$');

GRANT UPDATE (evidence) ON cta.consent_event TO cta_app;
GRANT UPDATE (evidence) ON cta.suppression TO cta_app;
