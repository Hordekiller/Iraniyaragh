import { Transform } from 'class-transformer';
import { MAX_CART_QUANTITY } from './cart.constants';
import {
  IsInt,
  IsNotEmpty,
  IsString,
  Max,
  MaxLength,
  Matches,
  Min,
} from 'class-validator';

export class CartLineDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(191)
  variantId!: string;

  @IsInt() @Min(1) @Max(MAX_CART_QUANTITY) quantity!: number;
}

export class PublicBundleReferenceDto {
  @IsString() @Matches(/^[A-Za-z0-9_-]{1,64}$/u) promotionId!: string;
  @IsInt() @Min(1) @Max(2_147_483_647) expectedVersion!: number;
}

export class PublicBundleCommitDto extends PublicBundleReferenceDto {
  @IsString() @Matches(/^[a-f0-9]{64}$/u) previewKey!: string;
}
