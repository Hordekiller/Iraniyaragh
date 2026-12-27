import { BadRequestException, Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { BaleOperator, BaleOperatorGuard, type BaleOperatorPrincipal } from './bale-operator.guard';
import { BalePanelService } from './bale-panel.service';

function cursorParam(query: Record<string, unknown>, key: string): string | undefined {
  if (Object.keys(query).some(k => k !== key)) throw new BadRequestException();
  const value = query[key];
  if (value !== undefined && typeof value !== 'string') throw new BadRequestException();
  return value;
}

@ApiExcludeController()
@Controller({ path: 'bale/operator/support', version: '1' })
@UseGuards(BaleOperatorGuard)
export class BalePanelController {
  constructor(@Inject(BalePanelService) private readonly panel: BalePanelService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async queue(@BaleOperator() operator: BaleOperatorPrincipal, @Query() query: Record<string, unknown>) {
    return { data: await this.panel.queue(operator, cursorParam(query, 'cursor')) };
  }

  @Get(':threadId')
  @Header('Cache-Control', 'private, no-store')
  async thread(@BaleOperator() operator: BaleOperatorPrincipal, @Param('threadId') id: string, @Query() query: Record<string, unknown>) {
    return { data: await this.panel.thread(operator, id, cursorParam(query, 'before')) };
  }

  @Get(':threadId/images/:imageId')
  @Header('Cache-Control', 'private, no-store')
  async image(@BaleOperator() operator: BaleOperatorPrincipal, @Param('threadId') id: string, @Param('imageId') imageId: string, @Query() query: Record<string, unknown>) {
    if (Object.keys(query).length) throw new BadRequestException();
    return { data: await this.panel.image(operator, id, imageId) };
  }

  @Post(':threadId/presence')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  async presence(@BaleOperator() operator: BaleOperatorPrincipal, @Param('threadId') id: string, @Body() body: unknown) {
    return { data: await this.panel.presence(operator, id, body) };
  }

  @Post(':threadId/replies')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  async reply(@BaleOperator() operator: BaleOperatorPrincipal, @Param('threadId') id: string, @Body() body: unknown) {
    return { data: await this.panel.reply(operator, id, body) };
  }
}
