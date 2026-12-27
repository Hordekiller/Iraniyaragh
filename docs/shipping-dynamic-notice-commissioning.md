# Inactive shipping V2 notice evidence

This change promotes the reviewed notice evidence table from SQL-example-only
status into an additive Prisma migration. It does **not** expose a new checkout
route, activate any provider, enable dynamic pricing, book a parcel or authorize
additional shipping charges. Legacy fixed and pickup checkout are unchanged.

- A server-owned dynamic quote and its immutable notice are stored in the same
  serializable transaction. The standard notice and the free delivery notice
  have separate revision IDs and distinct SHA-256 digests.
- Before issuing or consuming notices the internal helper requires the existing
  dynamic flag, `SHIPPING_V2_NOTICE_EVIDENCE_ENABLED=true`, and the configured
  `SHIPPING_V2_NOTICE_APPROVAL_SHA256` matching the exact pair of notice texts.
  Missing or mismatched approval fails closed, including before any quote write.
- Future consumption must revalidate the current cart, customer/address, rate,
  policy and exact immutable acknowledgement in the **same existing serializable
  checkout transaction**. The recording helper is called only after quote and
  evidence linkage to the order, and is backed by deferred database checks.
- Acknowledgement is only evidence of the displayed quote notice. It never
  authorizes a future fee and cannot update an invoice or paid order.
- Free checkout preserves its free customer commitment, irrespective of carrier
  costs. Consumed notices retain their order evidence on cart/quote deletion;
  unconsumed notice rows follow existing quote pruning. No PII or provider
  secrets are stored in the notice. Staff do not input notice copy per order.

The SQL example remains historical documentation, **not** a migration or a
test setup step. The committed shipping consumption probe now uses the migrated
table and these helper entry points against synthetic fixture data only.

## Commissioning still blocked

Do not set the flags or route a customer until merchant approval of the exact
notice/settlement policy, retention review, manual tariff measurements, review
of customer consent and any refund/extra-payment workflow, production V2
route, web and Android implementation, multi-parcel compatibility, independent
review and staging acceptance are complete. Today the only checkout seam that
can consume a dynamic quote remains the isolated test rehearsal. Keep dynamic
shipping disabled on the VPS. This additive migration does not seed policy,
set credentials, change active tariffs, or rewrite previous paid amounts.
