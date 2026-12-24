import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';

export class HighlightSlideDto {
  @ApiProperty({type:String,maxLength:64}) @IsString() @MaxLength(64) id!: string;
  @ApiProperty({type:String,maxLength:128}) @IsString() @MaxLength(128) mediaId!: string;
  @ApiProperty({enum:['IMAGE','VIDEO']}) @IsIn(['IMAGE','VIDEO']) kind!: 'IMAGE' | 'VIDEO';
  @ApiProperty({type:String,maxLength:200}) @IsString() @MaxLength(200) alt!: string;
  @ApiPropertyOptional({type:String,nullable:true,maxLength:300}) @IsOptional() @IsString() @MaxLength(300) caption!: string | null;
  @ApiPropertyOptional({type:String,nullable:true,maxLength:300}) @IsOptional() @IsString() @MaxLength(300) href!: string | null;
  @ApiPropertyOptional({type:String,nullable:true,maxLength:40}) @IsOptional() @IsString() @MaxLength(40) ctaLabel!: string | null;
}
export class WebStoryEditorialDto {
  @ApiProperty({type:String,maxLength:160}) @IsString() @MaxLength(160) description!: string;
  @ApiProperty({type:Boolean}) @IsBoolean() rightsConfirmed!: boolean;
  @ApiProperty({type:Boolean}) @IsBoolean() editorialConfirmed!: boolean;
}
export class HighlightGroupDto {
  @ApiProperty({type:String,maxLength:64}) @IsString() @MaxLength(64) id!: string;
  @ApiProperty({type:String,maxLength:40}) @IsString() @MaxLength(40) title!: string;
  @ApiProperty({type:String,maxLength:128}) @IsString() @MaxLength(128) coverMediaId!: string;
  @ApiProperty({type:Boolean}) @IsBoolean() enabled!: boolean;
  @ApiPropertyOptional({type:String,nullable:true,maxLength:40}) @IsOptional() @IsString() @MaxLength(40) publishAt!: string | null;
  @ApiPropertyOptional({type:String,nullable:true,maxLength:40}) @IsOptional() @IsString() @MaxLength(40) unpublishAt!: string | null;
  @ApiPropertyOptional({type:WebStoryEditorialDto,nullable:true}) @IsOptional() @ValidateNested() @Type(() => WebStoryEditorialDto) webStory?: WebStoryEditorialDto | null;
  @ApiProperty({type:[HighlightSlideDto],minItems:1,maxItems:8}) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(8) @ValidateNested({ each: true }) @Type(() => HighlightSlideDto) slides!: HighlightSlideDto[];
}
export class HighlightsUpdateDto {
  @ApiProperty({type:Number,minimum:0,maximum:2147483646}) @IsInt() @Min(0) @Max(2147483646) expectedVersion!: number;
  @ApiProperty({type:[HighlightGroupDto],maxItems:12}) @IsArray() @ArrayMaxSize(12) @ValidateNested({ each: true }) @Type(() => HighlightGroupDto) groups!: HighlightGroupDto[];
}
