import { describe, expect, it } from 'vitest';
import { CHARGE_SHOWN, QUOTED_RATE, fillBlocks, type Block, type TokenValues } from '@/lib/policy-blocks';

const copy: Block[] = [
  { t: 'h2', text: 'Cost' },
  { t: 'p', text: `{{shippingRate}} ${CHARGE_SHOWN} Local pickup is free.` },
  { t: 'ul', items: [`{{shippingRate}} ${CHARGE_SHOWN}`] },
];
const filled = (shippingRate: string) => fillBlocks(copy, { shippingRate } as TokenValues);

describe('a shipping policy copy made while the shop charged a flat rate', () => {
  it('drops the line about the charge at checkout once shipping is quoted afterwards', () => {
    expect(filled(QUOTED_RATE)[1]).toEqual({ t: 'p', text: `${QUOTED_RATE} Local pickup is free.` });
    expect(filled(QUOTED_RATE)[2]).toEqual({ t: 'ul', items: [QUOTED_RATE] });
  });

  it('keeps it while checkout charges the rate', () => {
    const rate = 'Shipping is a flat $8 per order.';
    expect(filled(rate)[1]).toEqual({ t: 'p', text: `${rate} ${CHARGE_SHOWN} Local pickup is free.` });
  });
});
