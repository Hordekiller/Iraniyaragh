# Public storefront identity

The existing contact-settings page contains a "معرفی عمومی فروشگاه" editor. It controls two public, plain-text fields only:

- The short tagline (100 characters) appears in the header, footer, and the empty homepage-hero fallback.
- The organization description (240 characters) supplies the Organization JSON-LD on home, about, and contact pages. Non-default copy also appears as text in the footer.

The original defaults are unchanged. Resetting explicitly restores these defaults without changing contacts or trust seals. Publication requires the current contact version, settings.manage and fresh staff MFA; it shares the contact lock and audit transaction. The regular contact update cannot change identity, and the footer layout command does not accept it. Old readers without an identity field render the original defaults.

The footer's existing anonymous cached projection includes only the two validated public strings. Server pages and layout use the same bounded cached loader; no new client polling or root HTTP endpoint is introduced. Changes can take the existing cache interval to become visible.

Legal store identity, logo, PWA icon, social/contact information, title and description overrides for individual SEO pages, canonical/robots, shipping/return policy and financial settings are not editable through this command.
