import { Type } from 'class-transformer';
import { SalesSource } from '@prisma/client';
import {
  IsEnum,
  IsInt,
  Matches,
  Min,
  ValidateIf,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

import { DELIVERY_DESTINATION_ID } from './checkout-address';

class CheckoutDestinationDto {
  @IsInt() @Min(1) version!: number;
  @IsString() @Matches(DELIVERY_DESTINATION_ID) provinceId!: string;
  @IsString() @Matches(DELIVERY_DESTINATION_ID) cityId!: string;
}

export class CheckoutAddressDto {
  @ValidateIf((_object, value) => value !== undefined)
  @ValidateNested()
  @Type(() => CheckoutDestinationDto)
  destination?: CheckoutDestinationDto;
  @IsString() @IsNotEmpty() @MaxLength(32) provinceCode!: string;
  @IsString() @IsNotEmpty() @MaxLength(100) city!: string;
  @IsString() @IsNotEmpty() @MaxLength(500) address!: string;
  @IsString() @IsNotEmpty() @MaxLength(32) postalCode!: string;
  @IsString() @IsNotEmpty() @MaxLength(120) recipient!: string;
  @IsString() @IsNotEmpty() @MaxLength(32) mobile!: string;
}

export class CheckoutPreviewDto {
  @ValidateNested()
  @Type(() => CheckoutAddressDto)
  address!: CheckoutAddressDto;
}

export class CheckoutCreateDto extends CheckoutPreviewDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsString() @Matches(/^[a-f0-9]{64}$/u) redemptionKey?: string;
  @IsOptional() @IsEnum(SalesSource) salesSource?: SalesSource;
  @IsString() @IsNotEmpty() @MaxLength(128) shippingQuoteId!: string;
}
