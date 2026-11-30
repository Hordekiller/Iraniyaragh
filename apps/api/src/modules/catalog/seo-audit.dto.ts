import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export const SEO_AUDIT_KINDS = ['products', 'categories', 'brands', 'blog'] as const;
export const SEO_AUDIT_ISSUES = ['automatic_title', 'automatic_description', 'missing_content', 'missing_alt', 'duplicate_title', 'duplicate_description'] as const;
export type SeoAuditKind = typeof SEO_AUDIT_KINDS[number];
export type SeoAuditIssue = typeof SEO_AUDIT_ISSUES[number];

export class SeoAuditQueryDto {
  @IsOptional() @IsIn(SEO_AUDIT_KINDS) kind: SeoAuditKind = 'products';
  @IsOptional() @IsIn(SEO_AUDIT_ISSUES) issue: SeoAuditIssue = 'automatic_title';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) perPage = 25;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
}
