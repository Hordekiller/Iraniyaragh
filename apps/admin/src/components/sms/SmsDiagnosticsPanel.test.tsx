import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { SmsDiagnostics } from '@iranyaragh/contracts';
import { SmsDiagnosticsPanel } from './SmsDiagnosticsPanel';

const snapshot: SmsDiagnostics = { providerHealth: 'ok', circuitState: 'closed', lastSuccessfulSendAt: null, lastErrorClass: null };

describe('SMS delivery-report diagnostics', () => {
  it('does not infer handset delivery from a healthy provider or older contract', () => {
    render(<SmsDiagnosticsPanel diagnostics={snapshot} />);
    expect(screen.getByText(/آمار معتبر گزارش تحویل در دسترس نیست/)).toBeVisible();
    expect(screen.queryByText('تحویل تأییدشده به گوشی')).not.toBeInTheDocument();
  });
  it('separates provider acceptance, carrier acceptance, confirmed handset delivery and unknown reports', () => {
    render(<SmsDiagnosticsPanel diagnostics={{ ...snapshot, deliveryReports: {
      windowHours: 168, accepted: 15, handsetDelivered: 8, carrierAccepted: 2, pending: 1, failed: 1, unknown: 3,
    } }} deliveryStatusEnabled />);
    expect(screen.getByText('تحویل تأییدشده به گوشی')).toBeVisible();
    expect(screen.getByText('پذیرفته‌شده توسط اپراتور (نه گوشی)')).toBeVisible();
    expect(screen.getByText('وضعیت تحویل نامشخص')).toBeVisible();
    expect(screen.getByText(/پذیرش درخواست توسط SMS.ir یا اپراتور به معنی تحویل به گوشی نیست/)).toBeVisible();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
  it('suppresses malformed or contradictory aggregate values instead of reporting invented totals', () => {
    render(<SmsDiagnosticsPanel diagnostics={{ ...snapshot, deliveryReports: {
      windowHours: 168, accepted: 3, handsetDelivered: 4, carrierAccepted: 0, pending: 0, failed: 0, unknown: 0,
    } }} />);
    expect(screen.getByText(/آمار معتبر گزارش تحویل در دسترس نیست/)).toBeVisible();
    expect(screen.queryByText('تحویل تأییدشده به گوشی')).not.toBeInTheDocument();
  });
});
