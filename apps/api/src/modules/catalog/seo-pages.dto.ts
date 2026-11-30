import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { SeoMetadataDto } from './catalog.dto';

export class SeoPageUpdateDto extends SeoMetadataDto {
  @IsOptional() @IsString() @MaxLength(128) seoImageAssetId?: string | null;
  @IsInt() @Min(0) expectedVersion!: number;
}
