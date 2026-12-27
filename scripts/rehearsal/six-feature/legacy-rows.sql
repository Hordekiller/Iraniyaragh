SELECT 'order|' || to_jsonb(t)::text FROM "Order" t WHERE id='six-feature-order';
SELECT 'payment|' || to_jsonb(t)::text FROM "Payment" t WHERE id='six-feature-payment';
SELECT 'newsletter|' || to_jsonb(t)::text FROM "NewsletterConsent" t WHERE "userId"='crm-rehearsal-user';
