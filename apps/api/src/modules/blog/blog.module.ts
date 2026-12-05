import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { MediaModule } from '../media/media.module';
import { BlogMediaController } from './blog-media.controller';
import { BlogController } from './blog.controller';
import { BlogService } from './blog.service';

@Module({ imports: [AuditModule, MediaModule], controllers: [BlogController, BlogMediaController], providers: [BlogService], exports: [BlogService] })
export class BlogModule {}
