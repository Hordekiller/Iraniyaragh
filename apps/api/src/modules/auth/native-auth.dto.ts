import { IsString, Matches } from 'class-validator';
import { NATIVE_INSTANCE_ID_PATTERN } from './native-instance';

const REFRESH_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/u;

export class NativeRefreshDto {
  @IsString()
  @Matches(REFRESH_TOKEN_PATTERN, {
    message: 'refreshToken must be 43 base64url characters encoding 32 random bytes.',
  })
  refreshToken!: string;

  @IsString()
  @Matches(NATIVE_INSTANCE_ID_PATTERN, {
    message: 'instanceId must be 43 base64url characters encoding 32 random bytes.',
  })
  instanceId!: string;
}

export class NativeLogoutDto extends NativeRefreshDto {}
