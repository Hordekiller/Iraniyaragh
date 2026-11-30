import 'reflect-metadata';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { describe, expect, it } from 'vitest';
import { AttributeDefinitionCreateDto, AttributeOptionCreateDto, CategoryCreateDto, MoneyDto, ProductCreateDto, ProductDescriptionDto, ProductSeoUpdateDto, ProductVariantDto, VariantPriceUpdateDto } from './catalog.dto';

describe('MoneyDto', () => {
  it('accepts canonical integer Rial and rejects currencies that cannot be persisted', async () => {
    const rial = Object.assign(new MoneyDto(), { amount: '10000', currency: 'IRR' });
    const unsupported = Object.assign(new MoneyDto(), { amount: '10000', currency: 'USD' });

    await expect(validate(rial)).resolves.toHaveLength(0);
    await expect(validate(unsupported)).resolves.not.toHaveLength(0);
  });
});

describe('Attribute code DTOs', () => {
  it('reject one-character attribute and option codes', async () => {
    const attribute = Object.assign(new AttributeDefinitionCreateDto(), { code: 'a', name: 'Attribute' });
    const option = Object.assign(new AttributeOptionCreateDto(), { code: 'a', label: 'Option' });

    await expect(validate(attribute)).resolves.not.toHaveLength(0);
    await expect(validate(option)).resolves.not.toHaveLength(0);
  });

  it('accepts two-character canonical codes', async () => {
    const attribute = Object.assign(new AttributeDefinitionCreateDto(), { code: 'ab', name: 'Attribute' });
    const option = Object.assign(new AttributeOptionCreateDto(), { code: 'ab', label: 'Option' });

    await expect(validate(attribute)).resolves.toHaveLength(0);
    await expect(validate(option)).resolves.toHaveLength(0);
  });
});

describe('ProductDescriptionDto', () => {
  it('accepts a description with expectedVersion', async () => {
    const dto = Object.assign(new ProductDescriptionDto(), { description: '<p>متن</p>', expectedVersion: 3 });
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('accepts null description for clearing', async () => {
    const dto = Object.assign(new ProductDescriptionDto(), { description: null, expectedVersion: 0 });
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('requires expectedVersion and rejects too-large descriptions', async () => {
    const missing = Object.assign(new ProductDescriptionDto(), { description: 'x' });
    const tooLarge = Object.assign(new ProductDescriptionDto(), { description: 'x'.repeat(100_001), expectedVersion: 0 });
    expect((await validate(missing)).length).toBeGreaterThan(0);
    expect((await validate(tooLarge)).length).toBeGreaterThan(0);
  });
});

describe('SEO authoring DTOs', () => {
  it('requires a version and bounds reviewed metadata', async () => {
    expect(await validate(plainToInstance(ProductSeoUpdateDto, { seoTitle: 'لولا', expectedVersion: 3 }))).toHaveLength(0);
    expect((await validate(plainToInstance(ProductSeoUpdateDto, { seoTitle: 'x'.repeat(91), expectedVersion: 3 }))).length).toBeGreaterThan(0);
    expect((await validate(plainToInstance(ProductSeoUpdateDto, { seoTitle: 'لولا' }))).length).toBeGreaterThan(0);
  });

  it('bounds category FAQs and validates nested questions and answers', async () => {
    const base = { name: 'لولا', slug: 'hinges' };
    expect(await validate(plainToInstance(CategoryCreateDto, { ...base, seoFaq: [{ question: 'چه نوع لولایی؟', answer: 'نوع لولا را از مشخصات کالا انتخاب کنید.' }] }))).toHaveLength(0);
    expect((await validate(plainToInstance(CategoryCreateDto, { ...base, seoFaq: [{ question: 'x', answer: 'y' }] }))).length).toBeGreaterThan(0);
    expect((await validate(plainToInstance(CategoryCreateDto, { ...base, seoFaq: Array.from({ length: 13 }, () => ({ question: 'چه نوع لولایی؟', answer: 'نوع لولا را از مشخصات کالا انتخاب کنید.' })) }))).length).toBeGreaterThan(0);
  });
});

describe('ProductCreateDto', () => {
  it('accepts an explicitly unknown purchase cost while requiring a valid integer-IRR sale price', async () => {
    const unknownCost = Object.assign(new ProductVariantDto(), {
      sku: 'SKU-UNKNOWN-COST',
      costPrice: null,
      salePrice: Object.assign(new MoneyDto(), { amount: '125000', currency: 'IRR' }),
    });
    await expect(validate(unknownCost)).resolves.toHaveLength(0);

    const missingSale = Object.assign(new ProductVariantDto(), { sku: 'SKU-NO-SALE', costPrice: null });
    expect((await validate(missingSale)).length).toBeGreaterThan(0);
  });

  it('accepts a description up to the 100,000 character limit and rejects beyond', async () => {
    const base = { name: 'Product', slug: 'product' };
    const ok = Object.assign(new ProductCreateDto(), { ...base, description: 'x'.repeat(100_000) });
    const tooLarge = Object.assign(new ProductCreateDto(), { ...base, description: 'x'.repeat(100_001) });
    await expect(validate(ok)).resolves.toHaveLength(0);
    expect((await validate(tooLarge)).length).toBeGreaterThan(0);
  });

  it('allows creation only as a draft; other lifecycle states use the status action', async () => {
    const draft = Object.assign(new ProductCreateDto(), { name: 'Product', slug: 'product', status: 'DRAFT' });
    const published = Object.assign(new ProductCreateDto(), { name: 'Product', slug: 'product', status: 'PUBLISHED' });
    const archived = Object.assign(new ProductCreateDto(), { name: 'Product', slug: 'product', status: 'ARCHIVED' });
    await expect(validate(draft)).resolves.toHaveLength(0);
    expect((await validate(published)).length).toBeGreaterThan(0);
    expect((await validate(archived)).length).toBeGreaterThan(0);
  });
});

describe('VariantPriceUpdateDto', () => {
  it('accepts null as unknown cost and still validates sale price and version', async () => {
    const dto = Object.assign(new VariantPriceUpdateDto(), {
      costPrice: null,
      salePrice: Object.assign(new MoneyDto(), { amount: '125000', currency: 'IRR' }),
      expectedVersion: 1,
    });
    await expect(validate(dto)).resolves.toHaveLength(0);
  });
});
