import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { ProductSlugUpdateDto } from './catalog.dto';

describe('Product slug command validation', () => {
  it.each(['', 'Gray', 'x\n', '-gray', 'gray--duct', '../gray', 'a%2fb', 'a?x=b', 'a'.repeat(251)])('rejects invalid slug %j', async (slug) => {
    const input = Object.assign(new ProductSlugUpdateDto(), { slug, expectedVersion: 1 });
    expect(await validate(input)).toEqual([expect.objectContaining({ property: 'slug' })]);
  });

  it('requires a positive integer version and accepts a canonical slug', async () => {
    const input = Object.assign(new ProductSlugUpdateDto(), { slug: 'gray-duct-tape', expectedVersion: 0 });
    expect(await validate(input)).toEqual([expect.objectContaining({ property: 'expectedVersion' })]);
    input.expectedVersion = 1;
    expect(await validate(input)).toEqual([]);
  });
});
