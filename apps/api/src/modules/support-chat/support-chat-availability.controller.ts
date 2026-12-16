import { Controller, Get, Header } from '@nestjs/common';
import { ApiExcludeEndpoint } from '@nestjs/swagger';

const liveGates = ['SUPPORT_CHAT_ENABLED', 'SUPPORT_CHAT_BALE_OUTBOX_ENABLED', 'SUPPORT_CHAT_LAUNCHER_COMMISSIONED'];

@Controller({ path: 'support-chat', version: '1' })
export class SupportChatAvailabilityController {
  @Get('availability')
  @ApiExcludeEndpoint()
  @Header('Cache-Control', 'no-store')
  availability() {
    return { data: { enabled: process.env.NODE_ENV === 'production' && liveGates.every(flag => process.env[flag] === 'true') } };
  }
}
