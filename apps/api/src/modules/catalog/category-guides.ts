import { UnprocessableEntityException } from '@nestjs/common';
import type { CategoryGuideInput } from '@iranyaragh/contracts';
import type { Prisma } from '@prisma/client';

export const guideOptionSelect = { id: true, title: true, slug: true } as const;
export const livePosts = (): Prisma.BlogPostWhereInput => ({ status: 'PUBLISHED', publishedAt: { lte: new Date() } });

export function guideAudit(guides?: CategoryGuideInput[]) {
  return guides ? { guidePostIds: guides.map(guide => guide.postId) } : {};
}

// Called after the category write has locked its row, in the same transaction.
// Existing links can be retained or removed while a post is temporarily offline.
export async function replaceCategoryGuides(tx: Prisma.TransactionClient, categoryId: string, guides?: CategoryGuideInput[]) {
  if (!guides) return;
  const ids = guides.map(guide => guide.postId);
  if (ids.length) {
    const count = await tx.blogPost.count({ where: {
      id: { in: ids }, OR: [livePosts(), { categoryGuides: { some: { categoryId } } }],
    } });
    if (count !== ids.length) throw new UnprocessableEntityException({
      code: 'INVALID_REFERENCE', message: 'مقالهٔ جدید باید منتشرشده باشد و هر مقاله فقط یک بار انتخاب شود.',
    });
  }
  await tx.categoryGuide.deleteMany({ where: { categoryId } });
  if (guides.length) await tx.categoryGuide.createMany({
    data: guides.map(({ postId, label }, position) => ({ categoryId, postId, position, label: label?.trim() || null })),
  });
}
