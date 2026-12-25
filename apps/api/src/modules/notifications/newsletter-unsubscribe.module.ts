import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { NewsletterUnsubscribeController } from './newsletter-unsubscribe.controller';
import { NewsletterUnsubscribeService } from './newsletter-unsubscribe.service';

@Module({
  imports: [DatabaseModule, AuditModule, AuthModule],
  controllers: [NewsletterUnsubscribeController],
  providers: [NewsletterUnsubscribeService],
})
export class NewsletterUnsubscribeModule {}
