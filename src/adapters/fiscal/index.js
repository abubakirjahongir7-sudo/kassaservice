import { createMockFiscal } from './mock.js';
import { createAtolFiscal } from './atol.js';

export function createFiscal(settings) {
  if (settings.fiscal_driver === 'atol') {
    return createAtolFiscal({
      url: settings.atol_url,
      taxationType: settings.taxation_type,
      paymentObject: settings.payment_object,
    });
  }
  return createMockFiscal();
}
