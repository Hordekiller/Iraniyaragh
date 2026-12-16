/** Pure adapter for a verified public, forwardable catalog variant. No order data or routes. */
export type TorobCatalogVariant = Readonly<{
  productId: string; variantId: string; slug: string; title: string;
  priceRial: bigint; available: boolean; pricePublic: boolean; published: boolean;
  imageUrls: readonly string[]; createdAt: Date; updatedAt: Date;
  specs?: Readonly<Record<string, string | number>>;
}>;

const identifier = /^[A-Za-z0-9_-]{1,200}$/u;
function safeImage(raw: string): boolean {
  if (raw.length > 1000) return false;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function projectTorobProduct(input: TorobCatalogVariant, publicOrigin: string) {
  if (!input.published || !input.pricePublic) return null;
  if (!identifier.test(input.productId) || !identifier.test(input.variantId) ||
      !input.slug || input.slug === '.' || input.slug === '..' || /[/?#]/u.test(input.slug)) return null;
  const title = input.title.trim();
  if (!title || title.length > 500 || !input.imageUrls.length || !input.imageUrls.every(safeImage)) return null;
  const origin = new URL(publicOrigin);
  if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/') throw new Error('Invalid public catalog origin');
  const page = new URL('/products/' + encodeURIComponent(input.slug), origin);
  page.searchParams.set('variant', input.variantId);
  if (page.href.length > 1500) return null;
  // Storefront displays fractional toman. Never round a price that Torob cannot represent exactly.
  const toman = input.available ? input.priceRial / 10n : 0n;
  if (input.available && (input.priceRial < 10n || input.priceRial % 10n !== 0n ||
      toman > BigInt(Number.MAX_SAFE_INTEGER))) return null;
  if (!Number.isFinite(input.createdAt.getTime()) || !Number.isFinite(input.updatedAt.getTime())) return null;
  return {
    page_unique: input.variantId, page_url: page.href, product_group_id: input.productId,
    title, current_price: Number(toman), availability: input.available,
    image_links: [...input.imageUrls], spec: { ...input.specs },
    date_added: input.createdAt.toISOString(), date_updated: input.updatedAt.toISOString(),
  };
}
