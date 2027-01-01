'use strict';

// The contacts contract root exports unbuilt TypeScript. This explicit runtime
// subpath is consumable by Node's compiled API and browser bundles alike.
const DEFAULT_STOREFRONT_TRUST_SEAL = Object.freeze({ id: '8119011', code: 'rwTZwxgkNaMb5nO8mWJkYJWzTIGgPpV3' });
function isStorefrontTrustSeal(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.keys(value).length === 2 && typeof value.id === 'string' && /^[1-9][0-9]{0,11}$/.test(value.id) &&
    typeof value.code === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(value.code);
}
module.exports = { DEFAULT_STOREFRONT_TRUST_SEAL, isStorefrontTrustSeal };
