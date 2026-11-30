import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsString, Matches, MaxLength } from 'class-validator';

export class SeoBulkPreviewDto {
  @IsIn(['products', 'categories', 'brands']) kind!: 'products' | 'categories' | 'brands';
  @IsIn(['generate', 'reset']) mode!: 'generate' | 'reset';
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(25) @IsString({ each: true }) @MaxLength(128, { each: true }) ids!: string[];
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(2) @IsIn(['seoTitle', 'seoDescription'], { each: true }) fields!: Array<'seoTitle' | 'seoDescription'>;
}

export class SeoBulkApplyDto extends SeoBulkPreviewDto {
  @IsString() @Matches(/^[a-f0-9]{64}$/u) previewDigest!: string;
}
