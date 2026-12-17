-- C21: erasure (spec R-3-9) also reaches web-form and API enquiries from C14. The decision row
-- stays for counting; the hashed email, the hashed client address and the post fingerprint go.

GRANT UPDATE (email_key, client_key, fingerprint) ON cta.lead_submission TO cta_app;
