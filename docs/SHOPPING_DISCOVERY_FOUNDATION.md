# Shopping discovery foundation (#128)

Status: internal code only, default off. This is not an image-search service or a released AI assistant.

The existing Persian search endpoint and its public catalog eligibility policy are
the source of deterministic retrieval. The new internal port wraps that already
bounded search, permits only a narrowly validated text request with an explicit
trusted server policy, and returns minimal product identity citations. No new
HTTP endpoint, database table, external provider, upload or telemetry is added.
Price, stock and compatibility are intentionally absent; ordinary product
pages and checkout remain authoritative.

The image intent returns unavailable. Inputs containing bytes, links, personal
account identifiers or extra fields are rejected. Do not reuse catalog media
upload intents for customer images: those are staff-authorized publication flows,
not a private ephemeral customer-image processing contract.

Before enabling or building a public endpoint, approve #128's provider and
data-retention ADR (including user consent, local/private image processing or
explicitly approved external handling, malware/decompression checks, bounded
dimensions and size, metadata removal, deletion, IP/account rate limits,
model and version, cost and latency, circuit breakers and kill switch).
Require public-catalog citations, Persian/adversarial evaluations, independent
privacy/security review and human acceptance. No image or query is sent to a
third party by this foundation. No AI-generated commerce claims are enabled.

Focused unit tests cover policy off, unknown fields, unconfigured image intent,
query bounds, public projection, citation deduplication and failure fallback.
The existing public search route remains unchanged.
