import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { HelpEditorial, PageIntroCommand, PageIntroKey, PageIntroState } from '@iranyaragh/contracts';
import { getRequestId } from '../../common/request-context';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';

// Compile-time exhaustive keys, with no unbuilt contract value imported at API runtime.
const helpPages: Record<keyof HelpEditorial, number> = {
  'help-find-products': 8, 'help-compare-wishlist': 9, 'help-find-products-faq-answer': 10, 'help-compare-wishlist-body': 11,
};
const pages: Record<PageIntroKey, number> = {
  terms: 1, help: 2, 'help-checkout': 3, 'help-payment': 4, 'help-returns-support': 5, about: 6, contact: 7,
  ...helpPages,
};
function checkKey(key: string): asserts key is PageIntroKey {
  if (!Object.hasOwn(pages, key)) throw new NotFoundException();
}

// Persian prose only. Keep numbers, links, markup and contact details out of this surface.
export function validIntro(text: unknown): text is string {
  return typeof text === 'string' && text.length <= 300 && text === text.trim() &&
    /^[\u064b-\u0654آأإؤئءابتثجحخدذرزسشصضطظعغفقكلمنهويةىپچژگکیۀ\u200c ،؛؟!«»().]+$/u.test(text) &&
    /\p{L}/u.test(text) && !/\S{41}|\p{L}\.\p{L}/u.test(text) &&
    !/رایگان|هزینه|قیمت|تعرفه|تضمین|تومان|ریال|درصد|ساعته|روزه/u.test(text.replace(/[\p{M}\u200c]/gu, ''));
}

function validVersion(value: number) {
  return Number.isSafeInteger(value) && value >= 0 && value < 2147483647;
}

function validate(input: PageIntroCommand) {
  if (input && validVersion(input.expectedVersion)) {
    const size = Object.keys(input).length;
    if (input.action === 'publish' && size === 2) return;
    if (input.action === 'draft' && size === 3 && (input.text === null || validIntro(input.text))) return;
    if (input.action === 'restore' && size === 3 && validVersion(input.source) &&
        input.source > 0 && input.source <= input.expectedVersion) return;
  }
  throw new BadRequestException({ code: 'INVALID_REQUEST', message: 'Invalid page introduction.' });
}

@Injectable()
export class PageIntroService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
  ) {}

  async published(page: string) {
    if (!Object.hasOwn(pages, page)) return null;
    const row = await this.prisma.pageIntroRevision.findFirst({
      where: { page }, orderBy: { version: 'desc' }, select: { published: true },
    });
    return validIntro(row?.published) ? row.published : null;
  }

  async publishedHelp(): Promise<HelpEditorial> {
    const rows = await this.prisma.$queryRaw<Array<{page:string;published:string|null}>>`
      SELECT DISTINCT ON ("page") "page", "published"
      FROM "PageIntroRevision" WHERE "page" IN (${Prisma.join(Object.keys(helpPages))})
      ORDER BY "page", "version" DESC
    `;
    return Object.fromEntries(rows.flatMap(row => validIntro(row.published) ? [[row.page, row.published]] : [])) as HelpEditorial;
  }

  async read(page: string): Promise<PageIntroState> {
    checkKey(page);
    const row = await this.prisma.pageIntroRevision.findFirst({
      where: { page }, orderBy: { version: 'desc' }, select: { version: true, draft: true, published: true },
    });
    const history = await this.prisma.pageIntroRevision.findMany({
      where: { page, action: 'publish', version: { lte: row?.version ?? 0 } },
      orderBy: { version: 'desc' }, take: 20, select: { version: true, published: true, createdAt: true },
    });
    return {
      ...(row ?? { version: 0, draft: null, published: null }),
      history: history.map(item => ({ ...item, createdAt: item.createdAt.toISOString() })),
    };
  }

  async write(page: string, actorId: string, input: PageIntroCommand) {
    checkKey(page);
    validate(input);
    const { action, expectedVersion } = input;
    const text = input.action === 'draft' ? input.text : null;
    const source = input.action === 'restore' ? input.source : null;
    const commandHash = createHash('sha256').update(JSON.stringify([page, actorId, expectedVersion, action, text, source])).digest('hex');
    const version = expectedVersion + 1;
    await this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(183741952, ${pages[page]}::integer)`;
      const current = await tx.pageIntroRevision.findFirst({ where: { page }, orderBy: { version: 'desc' } });
      if ((current?.version ?? 0) !== expectedVersion) {
        // A retry must match the actor and exact command at this version.
        const prior = await tx.pageIntroRevision.findUnique({ where: { page_version: { page, version } } });
        if (prior?.commandHash === commandHash) return;
        throw new ConflictException({ code: 'STALE_VERSION', message: 'Reload the page introduction.' });
      }
      let draft = action === 'draft' ? text : current?.draft ?? null;
      if (source !== null) {
        const saved = await tx.pageIntroRevision.findUnique({ where: { page_version: { page, version: source } } });
        if (saved?.action !== 'publish' || (saved.published !== null && !validIntro(saved.published))) {
          throw new BadRequestException({ code: 'INVALID_REQUEST', message: 'Unknown published revision.' });
        }
        draft = saved.published;
      }
      const published = action === 'publish' ? draft : current?.published ?? null;
      if (action === 'publish' && (published === (current?.published ?? null) || (draft !== null && !validIntro(draft)))) {
        throw new BadRequestException({ code: 'INVALID_REQUEST', message: 'No valid saved draft to publish.' });
      }
      await tx.pageIntroRevision.create({ data: { page, version, commandHash, action, draft, published } });
      await this.audit.record({
        actorId, requestId: getRequestId(), entityType: 'PageIntroRevision', entityId: page,
        action: 'storefront.intro.' + action, before: { version: expectedVersion }, after: { version, source },
      }, tx);
    }, { isolationLevel: 'ReadCommitted', timeout: 5000 });
    return { version };
  }
}
