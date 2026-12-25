import 'reflect-metadata';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { describe, expect, it } from 'vitest';
import { AppModule } from './app.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { NewsletterUnsubscribeModule } from './modules/notifications/newsletter-unsubscribe.module';
import { NewsletterUnsubscribeController } from './modules/notifications/newsletter-unsubscribe.controller';
import { NewsletterUnsubscribeService } from './modules/notifications/newsletter-unsubscribe.service';
import { NewsletterController } from './modules/notifications/newsletter.controller';

describe('AppModule newsletter wiring', () => {
  it('registers exactly one public unsubscribe module and the authenticated newsletter controller', () => {
    const imports: unknown[] = Reflect.getMetadata(MODULE_METADATA.IMPORTS, AppModule);
    expect(imports.filter(module => module === NewsletterUnsubscribeModule)).toHaveLength(1);
    expect(imports.filter(module => module === NotificationsModule)).toHaveLength(1);
    expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, NewsletterUnsubscribeModule)).toEqual([NewsletterUnsubscribeController]);
    expect(Reflect.getMetadata(MODULE_METADATA.PROVIDERS, NewsletterUnsubscribeModule)).toContain(NewsletterUnsubscribeService);
    expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, NotificationsModule)).toContain(NewsletterController);
    expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, NotificationsModule)).not.toContain(NewsletterUnsubscribeController);
  });
});
