# Documentary shipping cost report UI

A read-only panel below operational reports uses the existing
`GET /shipping/admin/financial-observations/report` contract. It only appears
for a staff session with both `reports.read` and
`shipping.costs.observe.read`. It makes no request on mount; a staff member
must explicitly submit a bounded UTC creation-date range (1–31 days,
exclusive end). Changing a range or unmounting the session aborts the request
and removes stale results.

The panel requires the exact server report basis and preserves integer IRR
decimal strings, including values exceeding JavaScript Number precision.
Malformed, inconsistent or unauthorized responses do not produce financial
numbers. A truly empty observation cohort is identified as unknown cost,
not zero expense. The report distinguishes sandbox data, latest documentary
evidence, and superseded historical observations. It does not infer profit,
loss, receivable, refund entitlement or merchant/provider settlement.

No backend route registration, permission grant, tariff changes, data
seeding, customer communication or money movement is included. The existing
`ShippingFinancialObservationModule.register` remains unmounted by default,
pending merchant-approved documentary physical/financial bounds, permission
commissioning, policy and isolated acceptance. HTTP 403, 404 and 503 leave
the UI in a clear unavailable state with no stale or fabricated data.
