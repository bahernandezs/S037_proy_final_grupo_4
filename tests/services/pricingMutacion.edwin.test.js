const { priceCheckout } = require('../../services/pricing');

describe('A2 — mejora de la suite propia de pricing', () => {
  it('acepta un cupón fijo igual al subtotal y cobra el envío', () => {
    const items = [{ productId: 1, quantity: 1, unitPrice: 25, taxRate: 0.1 }];

    const result = priceCheckout(items, { type: 'fixed', value: 25 });

    expect(result.discountCents).toBe(2500);
    expect(result.taxableCents).toBe(0);
    expect(result.shippingCents).toBe(500);
    expect(result.totalCents).toBe(500);
  });

  it('limita el reparto por línea al descuento que queda por asignar', () => {
    // Dos de los cuatro centavos se asignan a las primeras dos líneas.
    const items = [1, 2, 3, 4].map(productId => ({
      productId, quantity: 1, unitPrice: 0.01, taxRate: 0,
    }));

    const result = priceCheckout(items, { type: 'fixed', value: 0.02 });

    expect(result.discountCents).toBe(2);
    expect(result.lines.map(line => line.lineDiscountCents)).toEqual([1, 1, 0, 0]);
  });

  it('acepta una tasa de impuesto de 1 y la aplica a la base', () => {
    const items = [{ productId: 1, quantity: 1, unitPrice: 25, taxRate: 1 }];

    const result = priceCheckout(items);

    expect(result.lines[0].lineTaxCents).toBe(2500);
    expect(result.taxCents).toBe(2500);
    expect(result.totalCents).toBe(5500);
  });
});
