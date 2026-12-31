# Homepage V2: scoped performance and accessibility follow-up

## Verified source and changes

The existing bundled `cabinet-lift-hero.webp` is selected by the fourth lower promotional banner (`cabinet-lifts`, not the first LCP hero). Source resolution 1672 × 941, 110,500 bytes. Its prior `<img>` delivered the original on every viewport even when the browser displayed the reported ~665 × 374 slot. Static width candidates (480, 768, 1200) are generated from the original WebP with Pillow LANCZOS and quality 84; original retained as 1672w. No change to image layout, crop, width/height attributes, text, links, or admin-configured explicitly separate mobile artwork. `sizes` models real grouped/standalone container widths; the browser chooses by DPR. Only bundled allowlisted URLs receive `srcset`; arbitrary admin/CDN images are not rewritten or guessed. All lower promo images now lazy-load. HeroSlider is unchanged: first visible image is eager by default, with high fetchPriority; animated slide controls and exact dimensions are unchanged.

| Candidate | Resolution | Bytes | Reduction vs original |
| --- | --- | ---: | ---: |
| cabinet-lift-hero-480w | 480 × 270 | 14,904 | 86.5% |
| cabinet-lift-hero-768w | 768 × 432 | 30,742 | 72.2% |
| cabinet-lift-hero-1200w | 1200 × 675 | 61,222 | 44.6% |

For a 665 physical-pixel requirement (depending on device DPR and effective slot), 768w is the first candidate above the measured width and saves 79,758 bytes (~77.9 KiB). This is encoded asset size, **not** a measured network transfer or new Lighthouse score. The other three bundled banner images are likewise available in 480/768/1200 widths. Do not claim these savings until `currentSrc` and transfer sizes are verified in a real browser against the released page.

The analytics consent prompt is an in-flow, nonmodal notice. Replace `<aside role="dialog">` with native named `<section>` (region) while preserving inert SSR preview/hydration, keyboard-accessible details/buttons, settings-triggered focus, local consent state, acceptance/rejection, and GA4 collection gating. It is not a modal, so no focus trap or `aria-modal` should be added. Only markup/ref naming and role-based tests change, not tracking logic.

## Items requiring actual Lighthouse trace

The reported 19.1 KiB render-blocking CSS (~90 ms estimate) is not enough to distinguish required above-fold rules from unused CSS. Keep CSS blocking to prevent FOUC/layout instability until route-scoped extraction is validated against visual screenshots. The reported 125 KiB unused JS spans four bundles with no supplied URLs, coverage map, or trace; required navigation, search, quick-add, highlight viewer, auth and consent logic must not be deferred indiscriminately. The 12 KiB legacy JS/polyfills require exact module attribution and supported-browser data; no target changes or blanket removal. Two long tasks and layout shift require CPU/layout-shift trace attribution, viewport, consent choice, and field/lab context; do not infer root cause in the absence of traces. No unsupported performance claims.

## Release verification

Run unchanged production performance workflow with the dedicated PageSpeed API and actual deployment candidate (mobile and desktop) to collect raw Lighthouse audits. Record actual selected `currentSrc`, Network transferred size, LCP element, CLS source nodes, JS bundle URLs, and long-task attribution before deciding on further splitting. Verify mobile explicit artwork, normal lazy banners, hero LCP first image, focus/Tab/Enter on analytics notice, no GA4 before accept and after reject, no horizontal overflow. Keep fixture browser test and existing hero/accessibility/ecommerce tests. No deployment is implied by this branch.
