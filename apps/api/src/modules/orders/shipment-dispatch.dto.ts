import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class ShipmentDispatchDto {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9 _.-]*$/)
  carrier!: string;

  @IsOptional()
  @IsString()
  @MinLength(4)
  @MaxLength(120)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9-]*$/)
  trackingCode?: string | null;

  @IsOptional()
  @IsString()
  @MinLength(4)
  @MaxLength(100)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._-]*$/)
  handoffProofReference?: string;
}

export class ShipmentTrackingDto {
  @IsString()
  @MinLength(4)
  @MaxLength(120)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9-]*$/)
  trackingCode!: string;
}
