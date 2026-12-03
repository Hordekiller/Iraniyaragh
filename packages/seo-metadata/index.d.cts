export type ProductMetaInput = { name: string; descriptionText?: string | null; brandName?: string | null };
/** Deterministic fallback only; editorial metadata always takes precedence. */
export declare function productMetaDescription(input: ProductMetaInput): string;
