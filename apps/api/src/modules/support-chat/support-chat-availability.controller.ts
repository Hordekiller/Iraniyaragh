import { Controller, Get, Header } from '@nestjs/common';
import { ApiExcludeEndpoint } from '@nestjs/swagger';

import { supportChatAvailable } from './support-chat-availability';

@Controller({ path: 'support-chat', version: '1' })
export class SupportChatAvailabilityController {
  @Get('availability')
  @ApiExcludeEndpoint()
  @Header('Cache-Control', 'no-store')
  availability() {
    return { data: { enabled: supportChatAvailable() } };
  }
}
