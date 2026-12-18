import {
  BadRequestException, Body, Controller, Delete, Get, HttpCode, Inject, Module, Param,
  Post, Query, Req, Res, UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AuditModule } from '../audit/audit.module';
import { BaleOperator, BaleOperatorGuard, type BaleOperatorPrincipal } from './bale-operator.guard';
import { BaleOperatorOrdersService } from './bale-operator-orders.service';
import { BalePanelController } from './bale-panel.controller';
import { BalePanelService } from './bale-panel.service';

@ApiExcludeController()
@Controller({ path: 'bale/operator', version: '1' })
export class BaleOperatorController {
  constructor(
    @Inject(BaleOperatorGuard) private readonly guard: BaleOperatorGuard,
    @Inject(BaleOperatorOrdersService) private readonly orders: BaleOperatorOrdersService,
  ) {}

  @Post('session')
  @HttpCode(200)
  session(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    return this.guard.launch(req, res, body);
  }

  @Delete('session')
  @UseGuards(BaleOperatorGuard)
  @HttpCode(204)
  logout() {
    // Successful release is atomic with checking the current token in the guard.
  }

  @Get('orders')
  @UseGuards(BaleOperatorGuard)
  list(@BaleOperator() operator: BaleOperatorPrincipal, @Query() query: Record<string, unknown>) {
    return this.orders.list(operator, query);
  }

  @Get('orders/:id')
  @UseGuards(BaleOperatorGuard)
  async detail(@BaleOperator() operator: BaleOperatorPrincipal, @Param('id') id: string, @Query() query: Record<string, unknown>) {
    if (Object.keys(query).length) throw new BadRequestException();
    const result = await this.orders.detail(operator, id);
    await this.guard.record(operator.slot, 'order-detail');
    return result;
  }
}

@Module({
  imports: [AuditModule],
  controllers: [BaleOperatorController, BalePanelController],
  providers: [BaleOperatorGuard, BaleOperatorOrdersService, BalePanelService],
})
export class BaleOperatorModule {}
