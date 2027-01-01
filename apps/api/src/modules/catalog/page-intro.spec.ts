import { describe, expect, it, vi } from 'vitest';
import { AuthGuard } from '../auth/auth.guard';
import { PageIntroService, validIntro } from './page-intro.service';
import { SeoPagesController } from './seo-pages.controller';

describe('editorial boundaries', () => {
  it('denies customers, insufficient permissions and stale MFA on edits', async () => {
    const actor = { authenticationLevel: 'CUSTOMER', permissions: new Set<string>(), authenticatedAt: new Date(0) };
    const guard = new AuthGuard({ resolveBearerToken: async () => actor } as never, { record: vi.fn() } as never);
    const check = (handler: unknown) => guard.canActivate({
      getHandler: () => handler, getClass: () => SeoPagesController,
      switchToHttp: () => ({ getRequest: () => ({ headers: {} }) }),
    } as never);
    const { introduction, editIntroduction } = SeoPagesController.prototype;
    for (const level of ['CUSTOMER', 'STAFF_MFA']) {
      actor.authenticationLevel = level;
      await expect(check(introduction)).rejects.toMatchObject({ status: 403 });
      await expect(check(editIntroduction)).rejects.toMatchObject({ status: 403 });
    }
    actor.permissions.add('settings.manage');
    expect(await check(introduction)).toBe(true);
    await expect(check(editIntroduction)).rejects.toMatchObject({ status: 401 });
    actor.authenticatedAt = new Date();
    expect(await check(editIntroduction)).toBe(true);
  });

  it('exposes only the validated publication on the existing SEO response', async () => {
    const findFirst = vi.fn().mockResolvedValue({ published: 'متن عمومی', draft: 'خصوصی' });
    const service = new PageIntroService({ pageIntroRevision: { findFirst } } as never, {} as never);
    const controller = new SeoPagesController({ getPublic: async () => ({ data: { seoTitle: 'عنوان' } }) } as never, service);
    expect(await controller.publicPage('contact')).toEqual({ data: { seoTitle: 'عنوان', intro: 'متن عمومی' } });
    findFirst.mockResolvedValue({ published: '<script>' });
    expect(await controller.publicPage('terms')).toEqual({ data: { seoTitle: 'عنوان' } });
    findFirst.mockRejectedValueOnce(new Error('unavailable'));
    expect(await controller.publicPage('help')).toEqual({ data: { seoTitle: 'عنوان' } });
    expect(await service.published('home')).toBeNull();
    await expect(service.read('__proto__')).rejects.toMatchObject({ status: 404 });
  });

  it('rejects markup, identifiers, amounts, control characters and excess text', async () => {
    for (const value of ['<script>alert(1)</script>', 'test@example.invalid', '۰۹۱۲', '١٢٣', '۱۲ ریال',
      'ارسال رایگان', 'سلام\u202e', 'کالا.ایران', 'ا'.repeat(41), 'یک '.repeat(105).trim(), '', ' ', 'hello', 'الف\nب']) {
      expect(validIntro(value)).toBe(false);
    }
    expect(validIntro('راهنمای پرداخت را بخوانید.')).toBe(true);
    expect(validIntro('یک '.repeat(99) + 'متن')).toBe(true);
    const service = new PageIntroService({} as never, {} as never);
    for (const command of [{ action: 'publish', expectedVersion: 1, text: 'مستقیم' },
      { action: 'draft', expectedVersion: -1, text: null }, { action: 'draft', expectedVersion: 0, text: '<img>' }]) {
      await expect(service.write('help', 'actor', command as never)).rejects.toMatchObject({ status: 400 });
    }
  });
});

it('forwards the authenticated actor and exact version and keeps staff reads separate', async () => {
  const state = { version: 2, draft: 'پیش‌نویس', published: null, history: [] };
  const read = vi.fn().mockResolvedValue(state);
  const write = vi.fn().mockResolvedValue({ version: 3 });
  const controller = new SeoPagesController({} as never, { read, write } as never);
  expect(await controller.introduction('terms')).toEqual({ data: state });
  expect(read).toHaveBeenCalledWith('terms');
  const body = { action: 'publish', expectedVersion: 2 } as const;
  expect(await controller.editIntroduction({ userId: 'operator' } as never, 'terms', body))
    .toEqual({ data: { version: 3 } });
  expect(write).toHaveBeenCalledWith('terms', 'operator', body);
});

it('exposes only validated public help slots', async () => {
  const queryRaw = vi.fn().mockResolvedValue([
    { page: 'help-find-products', published: 'متن عمومی' },
    { page: 'help-compare-wishlist', published: '<script>' },
    { page: 'help-compare-wishlist-body', published: null },
  ]);
  const service = new PageIntroService({ $queryRaw: queryRaw } as never, {} as never);
  const controller = new SeoPagesController({} as never, service);
  expect(await controller.publicHelpEditorial()).toEqual({ data: { 'help-find-products': 'متن عمومی' } });
  expect(queryRaw).toHaveBeenCalledTimes(1);
  expect(String(queryRaw.mock.calls[0][0])).toContain('SELECT DISTINCT ON');
});
