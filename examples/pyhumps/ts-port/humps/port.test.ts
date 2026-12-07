import { expect, test } from 'vitest';
import * as port from './src/port.js';

test('converts nested keys and leaves scalar array entries intact', () => {
  expect(port.camelize({ payee_id: [{ tax_id: 7 }, 'customer_id'] })).toEqual({
    payeeId: [{ taxId: 7 }, 'customer_id'],
  });
});

test('converts and recognizes the supported naming conventions', () => {
  expect(port.pascalize('invoice_total')).toBe('InvoiceTotal');
  expect(port.decamelize('HTTPHeader')).toBe('http_header');
  expect(port.kebabize('billingAddress')).toBe('billing-address');
  expect(port.dekebabize('billing-address')).toBe('billing_address');
  expect(port.is_camelcase('billingAddress')).toBe(true);
  expect(port.is_pascalcase('BillingAddress')).toBe(true);
  expect(port.is_kebabcase('billing-address')).toBe(true);
  expect(port.is_snakecase('billing_address')).toBe(true);
});
