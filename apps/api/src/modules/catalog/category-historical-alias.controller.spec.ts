import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { CatalogController } from './catalog.controller';

const id = 'category-1';
const slug = 'old-category';
const key = 'request-key-1';
const registration = { slug, evidence: 'Verified against archived catalog.' };
const revocation = { reason: 'Verified that historical scope differs.' };

function harness() {
  const catalog = {
    getCategoryHistoricalAlias: vi.fn(),
    registerCategoryHistoricalAlias: vi.fn(),
    revokeCategoryHistoricalAlias: vi.fn(),
  };
  const controller = new CatalogController(catalog as never, {} as never);
  const resolveBearerToken = vi.fn();
  const audit = { record: vi.fn() };
  const guard = new AuthGuard({ resolveBearerToken } as never, audit as never);
  return { controller, catalog, resolveBearerToken, audit, guard };
}

describe('historical alias staff routes', () => {
  it.each([
    ['historicalAliasStatus', 'GET', 'catalog.read', 'catalog.write'],
    ['registerCategoryHistoricalAlias', 'POST', 'catalog.write', 'catalog.read'],
    ['revokeHistoricalAlias', 'POST', 'catalog.write', 'catalog.read'],
  ] as const)('protects %s with staff MFA on %s', async (name, method, permission, otherPermission) => {
    const { controller, guard, resolveBearerToken, audit } = harness();
    const request = { method, originalUrl: '/catalog/admin/categories/id/historical-aliases', headers: { authorization: 'Bearer fixture' } };
    const context = {
      getHandler: () => controller[name],
      getClass: () => CatalogController,
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    resolveBearerToken
      .mockResolvedValueOnce({ userId: 'actor-1', authenticationLevel: 'CUSTOMER_OTP', permissions: new Set([permission]) })
      .mockResolvedValueOnce({ userId: 'actor-1', authenticationLevel: 'STAFF_MFA', permissions: new Set([otherPermission]) })
      .mockResolvedValueOnce({ userId: 'actor-1', authenticationLevel: 'STAFF_MFA', permissions: new Set([permission]) });
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(audit.record).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: 'auth.permission.denied', entityId: permission }));
  });

  it('forwards the category, slug, authenticated actor and idempotency key without substitution', async () => {
    const { controller, catalog } = harness();
    const principal = { userId: 'actor-1' } as AuthPrincipalContext;
    await controller.historicalAliasStatus(id, slug);
    await controller.registerCategoryHistoricalAlias(principal, key, id, registration);
    await controller.revokeHistoricalAlias(principal, key, id, slug, revocation);
    expect(catalog.getCategoryHistoricalAlias).toHaveBeenCalledExactlyOnceWith(id, slug);
    expect(catalog.registerCategoryHistoricalAlias).toHaveBeenCalledExactlyOnceWith('actor-1', key, id, registration);
    expect(catalog.revokeCategoryHistoricalAlias).toHaveBeenCalledExactlyOnceWith('actor-1', key, id, slug, revocation);
  });
});
