import { BadRequestException } from '@nestjs/common';
import { expect,it,vi } from 'vitest';
import type { PrismaService } from '../../database/prisma.service';
import { ShippingFinancialObservationReportService } from './shipping-financial-observation-report.service';

it('preserves HTTP exceptions and hides unexpected DB errors',async()=>{
 const transaction=vi.fn();
 const prisma={$transaction:transaction} as unknown as PrismaService;
 const policy={enabled:true,approvedRevision:'TEST-1',gatewayEnvironment:'sandbox',amountCapRial:1000n,maxGrossWeightGrams:1000,maxOuterDimensionMm:100};
 const service=new ShippingFinancialObservationReportService(prisma,policy);
 const range={from:'2026-01-01',toExclusive:'2026-01-02'};
 const denied=new BadRequestException('synthetic');
 transaction.mockRejectedValueOnce(denied);
 await expect(service.report(range)).rejects.toBe(denied);
 transaction.mockRejectedValueOnce(new Error('private DB detail'));
 await expect(service.report(range)).rejects.toMatchObject({status:500,response:{code:'SHIPPING_REPORT_UNAVAILABLE'}});
});
