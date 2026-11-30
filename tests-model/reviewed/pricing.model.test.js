'use strict';

const { priceCheckout, SHIPPING_THRESHOLD, SHIPPING_FEE } = require('../../services/pricing');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const item = (over = {}) => ({ productId: 'P1', quantity: 1, unitPrice: 10, taxRate: 0, ...over });
const pct = (value, minSubtotal = 0) => ({ type: 'percent', value, minSubtotal });
const fixed = (value) => ({ type: 'fixed', value });
const expectError = (fn, message) => expect(fn).toThrow(new Error(message));

function deepFreeze(obj) {
  Object.getOwnPropertyNames(obj).forEach((k) => {
    if (obj[k] && typeof obj[k] === 'object') deepFreeze(obj[k]);
  });
  return Object.freeze(obj);
}

// Generador pseudoaleatorio determinista (LCG) para pruebas de invariantes.
function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// ---------------------------------------------------------------------------
describe('constantes exportadas', () => {
  test('umbral y tarifa de envío', () => {
    expect(SHIPPING_THRESHOLD).toBe(50);
    expect(SHIPPING_FEE).toBe(5);
  });
});

// ---------------------------------------------------------------------------
describe('precisión monetaria y redondeo de precios unitarios', () => {
  test('3 × 0.10 da exactamente 0.3 (sin error de coma flotante)', () => {
    const r = priceCheckout([item({ quantity: 3, unitPrice: 0.1 })]);
    expect(r.lines[0].lineSubtotal).toBe(0.3);
    expect(r.subtotal).toBe(0.3);
    expect(r.subtotalCents).toBe(30);
  });

  test('0.10 + 0.20 en dos líneas da exactamente 0.3', () => {
    const r = priceCheckout([item({ unitPrice: 0.1 }), item({ unitPrice: 0.2 })]);
    expect(r.subtotal).toBe(0.3);
    expect(r.subtotalCents).toBe(30);
  });

  test('19.99 × 3 = 59.97 y supera el umbral de envío gratis', () => {
    const r = priceCheckout([item({ quantity: 3, unitPrice: 19.99 })]);
    expect(r.subtotal).toBe(59.97);
    expect(r.shipping).toBe(0);
    expect(r.total).toBe(59.97);
  });

  test.each([
    [0.004, 0, 0],
    [0.005, 1, 0.01],
    [0.015, 2, 0.02],
    [1.005, 101, 1.01],
    [2.994, 299, 2.99],
  ])('precio unitario %p se normaliza a %p centavos', (price, cents, unit) => {
    const r = priceCheckout([item({ unitPrice: price })]);
    expect(r.lines[0].unitPrice).toBe(unit);
    expect(r.lines[0].lineSubtotalCents).toBe(cents);
  });

  test('el redondeo por precio unitario se multiplica por la cantidad', () => {
    // 0.005 -> 1 centavo; × 10 = 10 centavos (no 5)
    const r = priceCheckout([item({ quantity: 10, unitPrice: 0.005 })]);
    expect(r.subtotalCents).toBe(10);
    expect(r.subtotal).toBe(0.1);
  });

  test('dos líneas de precio 0 sin cupón: descuento 0 por línea y total 5, sin NaN', () => {
  const r = priceCheckout([item({ productId: 'A', unitPrice: 0 }), item({ productId: 'B', unitPrice: 0 })]);
  expect(r.lines.map((l) => l.lineDiscountCents)).toEqual([0, 0]);
  expect(r.lines.map((l) => l.lineTaxCents)).toEqual([0, 0]);
  expect(r.total).toBe(5);
});
test('precio 0 es válido: subtotal 0, envío 5, total 5', () => {
    const r = priceCheckout([item({ unitPrice: 0 })]);
    expect(r.subtotal).toBe(0);
    expect(r.discount).toBe(0);
    expect(r.taxable).toBe(0);
    expect(r.tax).toBe(0);
    expect(r.shipping).toBe(5);
    expect(r.total).toBe(5);
  });

  test('línea de precio 0 junto a una de pago no altera el subtotal', () => {
    const r = priceCheckout([item({ unitPrice: 0, quantity: 7 }), item({ unitPrice: 12.34 })]);
    expect(r.subtotal).toBe(12.34);
    expect(r.lines[0].lineSubtotal).toBe(0);
  });

  test('cantidad grande: 1000 × 0.01 = 10', () => {
    const r = priceCheckout([item({ quantity: 1000, unitPrice: 0.01 })]);
    expect(r.subtotalCents).toBe(1000);
    expect(r.total).toBe(15);
  });

  test('cantidad como entero con decimal cero (2.0) es válida', () => {
    const r = priceCheckout([item({ quantity: 2.0, unitPrice: 5 })]);
    expect(r.subtotal).toBe(10);
  });
});

// ---------------------------------------------------------------------------
describe('frontera del envío', () => {
  test.each([
    [0.01, 5, 5.01],
    [49.99, 5, 54.99],
    [50, 0, 50],
    [50.01, 0, 50.01],
    [1000, 0, 1000],
  ])('subtotal %p sin cupón ni impuesto -> envío %p, total %p', (price, ship, total) => {
    const r = priceCheckout([item({ unitPrice: price })]);
    expect(r.shipping).toBe(ship);
    expect(r.total).toBe(total);
  });

  test('el umbral se evalúa tras normalizar a centavos (49.995 -> 50.00)', () => {
    const r = priceCheckout([item({ unitPrice: 49.995 })]);
    expect(r.subtotalCents).toBe(5000);
    expect(r.shipping).toBe(0);
  });

  test('el envío se decide con la base (después del descuento), no con el subtotal', () => {
    const exact = priceCheckout([item({ unitPrice: 60 })], fixed(10));
    expect(exact.taxable).toBe(50);
    expect(exact.shipping).toBe(0);
    expect(exact.total).toBe(50);

    const below = priceCheckout([item({ unitPrice: 60 })], fixed(10.01));
    expect(below.taxable).toBe(49.99);
    expect(below.shipping).toBe(5);
    expect(below.total).toBe(54.99);
  });

  test('el impuesto NO cuenta para el umbral de envío gratis', () => {
    const r = priceCheckout([item({ unitPrice: 49.5, taxRate: 0.1 })]);
    expect(r.tax).toBe(4.95);
    expect(r.shipping).toBe(5);
    expect(r.total).toBe(59.45);
  });

  test('cupón porcentual que deja la base justo en 50 da envío gratis', () => {
    const r = priceCheckout([item({ unitPrice: 100 })], pct(0.5));
    expect(r.taxable).toBe(50);
    expect(r.shipping).toBe(0);
    expect(r.total).toBe(50);
  });

  test('cupón porcentual que baja la base de 50 activa el envío', () => {
    const r = priceCheckout([item({ unitPrice: 100 })], pct(0.6));
    expect(r.discount).toBe(60);
    expect(r.taxable).toBe(40);
    expect(r.shipping).toBe(5);
    expect(r.total).toBe(45);
  });
});

// ---------------------------------------------------------------------------
describe('impuestos', () => {
  test('el impuesto se redondea por línea, no sobre el total', () => {
    // 3 líneas de 5 centavos con 10%: 0.5 -> 1 centavo cada una (3), no 1.5 -> 2
    const r = priceCheckout([
      item({ unitPrice: 0.05, taxRate: 0.1 }),
      item({ unitPrice: 0.05, taxRate: 0.1 }),
      item({ unitPrice: 0.05, taxRate: 0.1 }),
    ]);
    expect(r.lines.map((l) => l.lineTaxCents)).toEqual([1, 1, 1]);
    expect(r.taxCents).toBe(3);
    expect(r.tax).toBe(0.03);
    expect(r.total).toBe(5.18);
  });

  test.each([
    [10.0, 0.0825, 0.83], // 82.5 centavos -> 83 (mitad hacia arriba)
    [9.99, 0.0825, 0.82], // 82.4175 -> 82
    [10.0, 1, 10],
    [10.0, 0, 0],
    [0.01, 0.5, 0.01], // 0.5 centavo -> 1
    [0.01, 0.49, 0],
  ])('base %p con tasa %p -> impuesto %p', (price, rate, tax) => {
    const r = priceCheckout([item({ unitPrice: price, taxRate: rate })]);
    expect(r.tax).toBe(tax);
  });

  test('tasa 1 (100%) duplica la base', () => {
    const r = priceCheckout([item({ unitPrice: 10, taxRate: 1 })]);
    expect(r.total).toBe(25); // 10 + 10 + 5 envío
  });

  test('tasas distintas por línea con cupón fijo: el impuesto usa la base de cada línea', () => {
    const r = priceCheckout(
      [item({ productId: 'A', unitPrice: 10, taxRate: 0.2 }), item({ productId: 'B', unitPrice: 10, taxRate: 0 })],
      fixed(5),
    );
    expect(r.lines.map((l) => l.lineDiscount)).toEqual([2.5, 2.5]);
    expect(r.lines[0].lineTax).toBe(1.5); // (10 - 2.5) × 0.2
    expect(r.lines[1].lineTax).toBe(0);
    expect(r.tax).toBe(1.5);
    expect(r.taxable).toBe(15);
    expect(r.shipping).toBe(5);
    expect(r.total).toBe(21.5);
  });

  test('con descuento del 100% el impuesto es 0 aunque la tasa sea alta', () => {
    const r = priceCheckout([item({ unitPrice: 10, taxRate: 0.2 }), item({ unitPrice: 20, taxRate: 0.2 })], pct(1));
    expect(r.discount).toBe(30);
    expect(r.taxable).toBe(0);
    expect(r.tax).toBe(0);
    expect(r.shipping).toBe(5);
    expect(r.total).toBe(5);
  });

  test('el impuesto total es la suma de los impuestos de línea', () => {
    const r = priceCheckout([
      item({ unitPrice: 3.33, quantity: 3, taxRate: 0.07 }),
      item({ unitPrice: 8.1, taxRate: 0.0825 }),
      item({ unitPrice: 0.99, quantity: 2, taxRate: 0.21 }),
    ]);
    expect(r.taxCents).toBe(r.lines.reduce((s, l) => s + l.lineTaxCents, 0));
  });
});

// ---------------------------------------------------------------------------
describe('cupón porcentual', () => {
  test('redondea el descuento al centavo (mitad hacia arriba)', () => {
    const r = priceCheckout([item({ unitPrice: 10.05 })], pct(0.5)); // 502.5 -> 503
    expect(r.discountCents).toBe(503);
    expect(r.discount).toBe(5.03);
    expect(r.taxable).toBe(5.02);
    expect(r.total).toBe(10.02);
  });

  test('valor fraccionario: 33.33% de 100 = 33.33', () => {
    const r = priceCheckout([item({ unitPrice: 100 })], pct(0.3333));
    expect(r.discount).toBe(33.33);
    expect(r.taxable).toBe(66.67);
    expect(r.shipping).toBe(0);
  });

  test('valor mínimo que redondea a cero centavos no descuenta nada', () => {
    const r = priceCheckout([item({ unitPrice: 10 })], pct(0.0001));
    expect(r.discount).toBe(0);
    expect(r.taxable).toBe(10);
    expect(r.coupon).toEqual({ type: 'percent', value: 0.0001, minSubtotal: 0 });
  });

  test('value = 1 (100%) es válido y deja base 0', () => {
    const r = priceCheckout([item({ unitPrice: 25 })], pct(1));
    expect(r.discount).toBe(25);
    expect(r.taxable).toBe(0);
    expect(r.total).toBe(5);
  });

  test('minSubtotal = 0 es válido, incluso con subtotal 0', () => {
    const r = priceCheckout([item({ unitPrice: 0 })], pct(0.5, 0));
    expect(r.discount).toBe(0);
    expect(r.total).toBe(5);
  });

  test('frontera del mínimo en centavos', () => {
    const cart = [item({ unitPrice: 9.99 })];
    expect(priceCheckout(cart, pct(0.1, 9.99)).discount).toBe(1); // igual -> aplica
    expectError(() => priceCheckout(cart, pct(0.1, 10)), 'Coupon minimum not met');
  });

  test('minSubtotal con fracción de centavo se normaliza antes de comparar', () => {
    const cart = [item({ unitPrice: 9.99 })];
    expect(priceCheckout(cart, pct(0.1, 9.994)).discount).toBe(1); // 999.4 -> 999
    expectError(() => priceCheckout(cart, pct(0.1, 9.995)), 'Coupon minimum not met'); // 999.5 -> 1000
  });

  test('el mínimo se compara con el subtotal total del carrito, no con una línea', () => {
    const cart = [item({ unitPrice: 6 }), item({ unitPrice: 6 })];
    const r = priceCheckout(cart, pct(0.5, 12));
    expect(r.discount).toBe(6);
  });

  test('el mínimo se compara con el subtotal antes del descuento', () => {
    const r = priceCheckout([item({ unitPrice: 100 })], pct(0.9, 100));
    expect(r.discount).toBe(90);
    expect(r.taxable).toBe(10);
  });

  test('minSubtotal fraccionario aparece normalizado en el cupón interpretado', () => {
    const r = priceCheckout([item({ unitPrice: 10 })], pct(0.15, 0.005));
    expect(r.coupon).toEqual({ type: 'percent', value: 0.15, minSubtotal: 0.01 });
  });

  test('el cupón interpretado descarta propiedades extra', () => {
    const r = priceCheckout([item({ unitPrice: 10 })], { type: 'percent', value: 0.1, minSubtotal: 5, code: 'X', foo: 1 });
    expect(r.coupon).toEqual({ type: 'percent', value: 0.1, minSubtotal: 5 });
  });
});

// ---------------------------------------------------------------------------
describe('cupón fijo', () => {
  test('igual al subtotal: descuento total y base 0', () => {
    const r = priceCheckout([item({ unitPrice: 10 })], fixed(10));
    expect(r.discount).toBe(10);
    expect(r.taxable).toBe(0);
    expect(r.shipping).toBe(5);
    expect(r.total).toBe(5);
  });

  test('un centavo por encima del subtotal falla', () => {
    expectError(() => priceCheckout([item({ unitPrice: 10 })], fixed(10.01)), 'Coupon exceeds subtotal');
  });

  test('la comparación se hace en centavos normalizados', () => {
    const cart = [item({ unitPrice: 10 })];
    expect(priceCheckout(cart, fixed(10.004)).discount).toBe(10); // 1000.4 -> 1000
    expectError(() => priceCheckout(cart, fixed(10.005)), 'Coupon exceeds subtotal'); // 1000.5 -> 1001
  });

  test('con subtotal 0 cualquier cupón fijo falla', () => {
    expectError(() => priceCheckout([item({ unitPrice: 0 })], fixed(0.01)), 'Coupon exceeds subtotal');
  });

  test('puede ser mayor que una línea siempre que no supere el subtotal total', () => {
    const r = priceCheckout([item({ unitPrice: 5 }), item({ unitPrice: 10 })], fixed(12));
    expect(r.discount).toBe(12);
    expect(r.lines.map((l) => l.lineDiscount)).toEqual([4, 8]);
  });

  test('el valor se redondea al centavo y el cupón interpretado refleja el descuento real', () => {
    const r = priceCheckout([item({ unitPrice: 10 })], fixed(2.499));
    expect(r.discount).toBe(2.5);
    expect(r.coupon).toEqual({ type: 'fixed', value: 2.5 });
  });

  test('0.005 se redondea a 1 centavo', () => {
    const r = priceCheckout([item({ unitPrice: 10 })], fixed(0.005));
    expect(r.discountCents).toBe(1);
    expect(r.discount).toBe(0.01);
  });

  test('valor positivo menor a medio centavo es válido pero descuenta 0 (comportamiento actual)', () => {
    const r = priceCheckout([item({ unitPrice: 10 })], fixed(0.001));
    expect(r.discount).toBe(0);
    expect(r.taxable).toBe(10);
    expect(r.coupon).toEqual({ type: 'fixed', value: 0 });
  });

  test('ignora minSubtotal (incluso inválido) y propiedades extra', () => {
    const r = priceCheckout([item({ unitPrice: 20 })], { type: 'fixed', value: 5, minSubtotal: -99, code: 'X' });
    expect(r.discount).toBe(5);
    expect(r.coupon).toEqual({ type: 'fixed', value: 5 });
  });

  test('cupón undefined o null equivale a no tener cupón', () => {
    const base = priceCheckout([item({ unitPrice: 20 })]);
    expect(priceCheckout([item({ unitPrice: 20 })], null)).toEqual(base);
    expect(priceCheckout([item({ unitPrice: 20 })], undefined)).toEqual(base);
    expect(base.coupon).toBeNull();
    expect(base.discount).toBe(0);
    expect(base.discountCents).toBe(0);
  });
});

// ---------------------------------------------------------------------------
describe('reparto del descuento entre líneas', () => {
  test('tres líneas iguales con 1.00 de descuento -> [0.33, 0.33, 0.34]; el resto cae en la última', () => {
    const r = priceCheckout([item({ unitPrice: 1 }), item({ unitPrice: 1 }), item({ unitPrice: 1 })], fixed(1));
    expect(r.lines.map((l) => l.lineDiscountCents)).toEqual([33, 33, 34]);
    expect(r.lines.map((l) => l.lineDiscount)).toEqual([0.33, 0.33, 0.34]);
  });

  test('el impuesto por línea se calcula sobre la base repartida', () => {
    const r = priceCheckout(
      [item({ unitPrice: 1, taxRate: 0.1 }), item({ unitPrice: 1, taxRate: 0.1 }), item({ unitPrice: 1, taxRate: 0.1 })],
      fixed(1),
    );
    // bases 67, 67, 66 -> impuestos 6.7, 6.7, 6.6 -> 7, 7, 7
    expect(r.lines.map((l) => l.lineTaxCents)).toEqual([7, 7, 7]);
    expect(r.tax).toBe(0.21);
    expect(r.total).toBe(7.21);
  });

  test('reparto proporcional al subtotal de línea', () => {
    const r = priceCheckout([item({ unitPrice: 10 }), item({ unitPrice: 30 })], fixed(4));
    expect(r.lines.map((l) => l.lineDiscount)).toEqual([1, 3]);
  });

  test('el peso de la línea incluye la cantidad', () => {
    const r = priceCheckout([item({ unitPrice: 1, quantity: 3 }), item({ unitPrice: 1, quantity: 1 })], fixed(2));
    expect(r.lines.map((l) => l.lineDiscountCents)).toEqual([150, 50]);
  });

  test('pesos 1:2 con 1.00 -> [33, 67]', () => {
    const r = priceCheckout([item({ unitPrice: 1 }), item({ unitPrice: 2 })], fixed(1));
    expect(r.lines.map((l) => l.lineDiscountCents)).toEqual([33, 67]);
  });

  test('la mitad exacta se redondea hacia arriba en líneas intermedias (dos líneas de 0.05, 1 centavo)', () => {
    const r = priceCheckout([item({ unitPrice: 0.05 }), item({ unitPrice: 0.05 })], fixed(0.01));
    expect(r.lines.map((l) => l.lineDiscountCents)).toEqual([1, 0]);
  });

  test('el redondeo hacia arriba nunca asigna más que el descuento total (se recorta a lo restante)', () => {
    // 4 líneas de 5 centavos, descuento 2: cada parte = 0.5 -> 1, pero solo quedan 2 centavos
    const r = priceCheckout(
      [item({ unitPrice: 0.05 }), item({ unitPrice: 0.05 }), item({ unitPrice: 0.05 }), item({ unitPrice: 0.05 })],
      fixed(0.02),
    );
    expect(r.lines.map((l) => l.lineDiscountCents)).toEqual([1, 1, 0, 0]);
    expect(r.discountCents).toBe(2);
  });

  test('descuento de 1 centavo entre tres líneas iguales va completo a la última', () => {
    const r = priceCheckout([item({ unitPrice: 1 }), item({ unitPrice: 1 }), item({ unitPrice: 1 })], fixed(0.01));
    expect(r.lines.map((l) => l.lineDiscountCents)).toEqual([0, 0, 1]);
  });

  test('línea de precio 0 recibe 0 de descuento (en medio y al final)', () => {
    const middle = priceCheckout([item({ unitPrice: 10 }), item({ unitPrice: 0 }), item({ unitPrice: 10 })], fixed(1));
    expect(middle.lines.map((l) => l.lineDiscountCents)).toEqual([50, 0, 50]);

    const last = priceCheckout([item({ unitPrice: 10 }), item({ unitPrice: 0 })], fixed(1));
    expect(last.lines.map((l) => l.lineDiscountCents)).toEqual([100, 0]);

    const first = priceCheckout([item({ unitPrice: 0 }), item({ unitPrice: 10 })], fixed(1));
    expect(first.lines.map((l) => l.lineDiscountCents)).toEqual([0, 100]);
  });

  test('reparto de un cupón porcentual', () => {
    // subtotales 333 y 667, 15% de 1000 = 150 -> primera round(49.95)=50, última 100
    const r = priceCheckout([item({ unitPrice: 3.33 }), item({ unitPrice: 6.67 })], pct(0.15));
    expect(r.discountCents).toBe(150);
    expect(r.lines.map((l) => l.lineDiscountCents)).toEqual([50, 100]);
  });

  test('una sola línea absorbe todo el descuento', () => {
    const r = priceCheckout([item({ unitPrice: 20 })], fixed(7.77));
    expect(r.lines[0].lineDiscountCents).toBe(777);
    expect(r.lines[0].lineDiscount).toBe(7.77);
  });

  test('sin cupón todas las líneas tienen descuento 0', () => {
    const r = priceCheckout([item({ unitPrice: 5 }), item({ unitPrice: 6 })]);
    expect(r.lines.map((l) => l.lineDiscountCents)).toEqual([0, 0]);
  });
});

// ---------------------------------------------------------------------------
describe('validación del carrito', () => {
  test.each([
    ['arreglo vacío', []],
    ['null', null],
    ['undefined', undefined],
    ['objeto', {}],
    ['objeto tipo arreglo', { length: 1, 0: item() }],
    ['cadena', 'abc'],
    ['número', 42],
  ])('carrito inválido (%s) -> Cart is empty', (_label, cart) => {
    expectError(() => priceCheckout(cart), 'Cart is empty');
  });

  test('carrito vacío tiene prioridad sobre un cupón inválido', () => {
    expectError(() => priceCheckout([], 'SAVE10'), 'Cart is empty');
  });

  test('un cupón inválido tiene prioridad sobre una línea inválida', () => {
    expectError(() => priceCheckout([item({ quantity: 0 })], 'SAVE10'), 'Only one coupon is allowed');
  });
});

describe('validación de líneas', () => {
  const QTY = 'Quantity must be a positive integer';
  const PRICE = 'Price must be zero or greater';
  const TAX = 'Tax rate must be between 0 and 1';

  test.each([
    ['null', null],
    ['undefined', undefined],
    ['0', 0],
    ['cadena vacía', ''],
    ['false', false],
  ])('línea %s -> error de cantidad', (_l, bad) => {
    expectError(() => priceCheckout([bad]), QTY);
  });

  test('línea vacía {} -> error de cantidad', () => {
    expectError(() => priceCheckout([{}]), QTY);
  });

  test.each([0, -1, 1.5, 0.99, '2', NaN, Infinity, -Infinity, null, undefined, true, []])(
    'cantidad %p -> error de cantidad',
    (q) => {
      expectError(() => priceCheckout([item({ quantity: q })]), QTY);
    },
  );

  test.each([-0.01, -1, -Infinity, Infinity, NaN, '10', null, undefined, true, {}])(
    'precio %p -> error de precio',
    (p) => {
      expectError(() => priceCheckout([item({ unitPrice: p })]), PRICE);
    },
  );

  test.each([-0.0001, -1, 1.0001, 2, NaN, Infinity, -Infinity, '0.1', null, undefined, false])(
    'tasa %p -> error de tasa',
    (t) => {
      expectError(() => priceCheckout([item({ taxRate: t })]), TAX);
    },
  );

  test.each([0, 1, 0.5, 0.0001])('tasa %p es válida', (t) => {
    expect(() => priceCheckout([item({ taxRate: t })])).not.toThrow();
  });

  test('orden de validación dentro de una línea: cantidad, luego precio, luego tasa', () => {
    expectError(() => priceCheckout([item({ quantity: 0, unitPrice: -1, taxRate: 2 })]), QTY);
    expectError(() => priceCheckout([item({ unitPrice: -1, taxRate: 2 })]), PRICE);
    expectError(() => priceCheckout([item({ taxRate: 2 })]), TAX);
  });

  test('una línea inválida en cualquier posición invalida todo el carrito', () => {
    expectError(() => priceCheckout([item(), item(), item({ unitPrice: -5 })]), PRICE);
    expectError(() => priceCheckout([item(), null]), QTY);
  });

  test('productId es opcional y se conserva tal cual', () => {
    const r = priceCheckout([{ quantity: 1, unitPrice: 1, taxRate: 0 }, item({ productId: 123 })]);
    expect(r.lines[0].productId).toBeUndefined();
    expect(r.lines[1].productId).toBe(123);
  });
});

describe('validación de cupones', () => {
  const cart = () => [item({ unitPrice: 100 })];
  const ONE = 'Only one coupon is allowed';
  const TYPE = 'Coupon type must be percent or fixed';
  const VALUE = 'Coupon value must be greater than zero';
  const MAX = 'Percent coupon cannot exceed 1';
  const MIN = 'Percent coupon requires a minimum subtotal';

  test.each([
    ['arreglo vacío', []],
    ['arreglo con cupón', [fixed(5)]],
    ['cadena', 'SAVE10'],
    ['cadena vacía', ''],
    ['número', 5],
    ['cero', 0],
    ['true', true],
    ['false', false],
  ])('cupón %s -> Only one coupon is allowed', (_l, c) => {
    expectError(() => priceCheckout(cart(), c), ONE);
  });

  test.each([
    ['sin tipo', {}],
    ['mayúsculas', { type: 'PERCENT', value: 0.1, minSubtotal: 0 }],
    ['tipo desconocido', { type: 'bogus', value: 1 }],
    ['tipo null', { type: null, value: 1 }],
    ['tipo numérico', { type: 5, value: 1 }],
  ])('tipo de cupón inválido (%s)', (_l, c) => {
    expectError(() => priceCheckout(cart(), c), TYPE);
  });

  describe.each([
    ['fixed', (v) => ({ type: 'fixed', value: v })],
    ['percent', (v) => ({ type: 'percent', value: v, minSubtotal: 0 })],
  ])('valor inválido en cupón %s', (_name, make) => {
    test.each([0, -0.5, -1, NaN, Infinity, -Infinity, '5', null, undefined, true])('valor %p', (v) => {
      expectError(() => priceCheckout(cart(), make(v)), VALUE);
    });
  });

  test('cupón sin value -> error de valor', () => {
    expectError(() => priceCheckout(cart(), { type: 'fixed' }), VALUE);
  });

  test.each([1.0000001, 1.01, 2, 10, 100])('cupón percent con value %p > 1', (v) => {
    expectError(() => priceCheckout(cart(), pct(v)), MAX);
  });

  test.each([
    ['ausente', undefined],
    ['null', null],
    ['cadena', '10'],
    ['negativo', -1],
    ['-0.01', -0.01],
    ['NaN', NaN],
    ['Infinity', Infinity],
    ['-Infinity', -Infinity],
  ])('cupón percent con minSubtotal %s', (_l, m) => {
    expectError(() => priceCheckout(cart(), { type: 'percent', value: 0.1, minSubtotal: m }), MIN);
  });

  test('orden de validación del cupón: tipo, valor, máximo, mínimo', () => {
    expectError(() => priceCheckout(cart(), { type: 'x', value: 0 }), TYPE);
    expectError(() => priceCheckout(cart(), { type: 'percent', value: 0, minSubtotal: undefined }), VALUE);
    expectError(() => priceCheckout(cart(), { type: 'percent', value: Infinity }), VALUE);
    expectError(() => priceCheckout(cart(), { type: 'percent', value: 2 }), MAX);
    expectError(() => priceCheckout(cart(), { type: 'percent', value: 0.5 }), MIN);
  });

  test('el cupón se valida aunque el carrito sea válido y sin importar su monto', () => {
    expectError(() => priceCheckout([item({ unitPrice: 0 })], { type: 'percent', value: 2, minSubtotal: 0 }), MAX);
  });
});

// ---------------------------------------------------------------------------
describe('forma del resultado', () => {
  test('resultado completo sin cupón para una línea', () => {
    const r = priceCheckout([{ productId: 'A', quantity: 2, unitPrice: 3.5, taxRate: 0.1 }]);
    expect(r).toEqual({
      subtotal: 7,
      discount: 0,
      taxable: 7,
      tax: 0.7,
      shipping: 5,
      total: 12.7,
      subtotalCents: 700,
      discountCents: 0,
      taxableCents: 700,
      taxCents: 70,
      shippingCents: 500,
      totalCents: 1270,
      lines: [
        {
          productId: 'A',
          quantity: 2,
          unitPrice: 3.5,
          taxRate: 0.1,
          lineSubtotal: 7,
          lineDiscount: 0,
          lineTax: 0.7,
          lineSubtotalCents: 700,
          lineDiscountCents: 0,
          lineTaxCents: 70,
        },
      ],
      coupon: null,
    });
  });

  test('resultado completo con cupón porcentual y dos líneas', () => {
    const r = priceCheckout(
      [item({ productId: 'A', unitPrice: 40, taxRate: 0.1 }), item({ productId: 'B', unitPrice: 60, taxRate: 0.2 })],
      pct(0.1, 50),
    );
    expect(r.subtotal).toBe(100);
    expect(r.discount).toBe(10);
    expect(r.taxable).toBe(90);
    // A: 40 - 4 = 36 -> 3.6 ; B: 60 - 6 = 54 -> 10.8
    expect(r.lines.map((l) => l.lineTax)).toEqual([3.6, 10.8]);
    expect(r.tax).toBe(14.4);
    expect(r.shipping).toBe(0);
    expect(r.total).toBe(104.4);
    expect(r.coupon).toEqual({ type: 'percent', value: 0.1, minSubtotal: 50 });
  });

  test('las líneas conservan el orden de entrada', () => {
    const r = priceCheckout([item({ productId: 'z' }), item({ productId: 'a' }), item({ productId: 'm' })]);
    expect(r.lines.map((l) => l.productId)).toEqual(['z', 'a', 'm']);
  });

  test('los montos *Cents son enteros y los montos en unidades son cents/100', () => {
    const r = priceCheckout(
      [item({ unitPrice: 3.337, quantity: 3, taxRate: 0.0725 }), item({ unitPrice: 0.995, taxRate: 0.19 })],
      pct(0.123, 1),
    );
    ['subtotal', 'discount', 'taxable', 'tax', 'shipping', 'total'].forEach((k) => {
      expect(Number.isInteger(r[`${k}Cents`])).toBe(true);
      expect(r[k]).toBe(r[`${k}Cents`] / 100);
    });
    r.lines.forEach((l) => {
      ['lineSubtotal', 'lineDiscount', 'lineTax'].forEach((k) => {
        expect(Number.isInteger(l[`${k}Cents`])).toBe(true);
        expect(l[k]).toBe(l[`${k}Cents`] / 100);
      });
    });
  });

  test('total = base + impuesto + envío, también en centavos', () => {
    const r = priceCheckout([item({ unitPrice: 23.47, taxRate: 0.0825 })], fixed(3.2));
    expect(r.taxableCents).toBe(r.subtotalCents - r.discountCents);
    expect(r.totalCents).toBe(r.taxableCents + r.taxCents + r.shippingCents);
    expect(r.total).toBe(Number((r.taxable + r.tax + r.shipping).toFixed(2)));
  });
});

// ---------------------------------------------------------------------------
describe('inmutabilidad y pureza', () => {
  test('no modifica items ni cupón (objetos congelados en modo estricto)', () => {
    const items = deepFreeze([item({ unitPrice: 12.345, quantity: 3, taxRate: 0.1 }), item({ unitPrice: 7 })]);
    const coupon = deepFreeze(pct(0.15, 10));
    expect(() => priceCheckout(items, coupon)).not.toThrow();
  });

  test('las entradas quedan idénticas tras la llamada', () => {
    const items = [item({ unitPrice: 12.345, quantity: 3, taxRate: 0.1 }), item({ unitPrice: 7 })];
    const coupon = fixed(2.499);
    const before = JSON.stringify({ items, coupon });
    priceCheckout(items, coupon);
    expect(JSON.stringify({ items, coupon })).toBe(before);
    expect(items[0].unitPrice).toBe(12.345); // sin normalizar a centavos
    expect(coupon.value).toBe(2.499);
  });

  test('las líneas del resultado son objetos nuevos, no los items de entrada', () => {
    const items = [item()];
    const r = priceCheckout(items);
    expect(r.lines[0]).not.toBe(items[0]);
  });

  test('llamadas repetidas con las mismas entradas dan resultados iguales pero independientes', () => {
    const items = [item({ unitPrice: 9.99, taxRate: 0.1 }), item({ unitPrice: 5 })];
    const a = priceCheckout(items, pct(0.2));
    const b = priceCheckout(items, pct(0.2));
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    a.lines[0].lineTaxCents = 9999;
    a.total = -1;
    expect(priceCheckout(items, pct(0.2))).toEqual(b);
  });

  test('un error en una llamada no contamina la siguiente', () => {
    expect(() => priceCheckout([item()], fixed(999))).toThrow('Coupon exceeds subtotal');
    expect(priceCheckout([item()]).total).toBe(15);
  });
});

// ---------------------------------------------------------------------------
describe('invariantes (carritos pseudoaleatorios deterministas)', () => {
  const rng = makeRng(20260101);
  const rates = [0, 0.05, 0.0825, 0.1, 0.21, 1];

  const scenarios = Array.from({ length: 300 }, (_, i) => {
    const n = 1 + Math.floor(rng() * 6);
    const items = Array.from({ length: n }, (_u, j) =>
      item({
        productId: `P${i}-${j}`,
        quantity: 1 + Math.floor(rng() * 5),
        unitPrice: Math.floor(rng() * 6000) / 100,
        taxRate: rates[Math.floor(rng() * rates.length)],
      }),
    );
    const subtotalCents = items.reduce((s, it) => s + Math.round(it.unitPrice * 100) * it.quantity, 0);
    const kind = Math.floor(rng() * 3);
    let coupon = null;
    if (kind === 1 && subtotalCents > 0) coupon = fixed((1 + Math.floor(rng() * subtotalCents)) / 100);
    if (kind === 2) coupon = pct((1 + Math.floor(rng() * 100)) / 100, 0);
    return { items, coupon };
  });

  test.each(scenarios.map((s, i) => [i, s]))('escenario %#', (_i, { items, coupon }) => {
    const r = priceCheckout(items, coupon);

    expect(r.lines.reduce((s, l) => s + l.lineSubtotalCents, 0)).toBe(r.subtotalCents);
    expect(r.lines.reduce((s, l) => s + l.lineDiscountCents, 0)).toBe(r.discountCents);
    expect(r.lines.reduce((s, l) => s + l.lineTaxCents, 0)).toBe(r.taxCents);
    expect(r.taxableCents).toBe(r.subtotalCents - r.discountCents);
    expect(r.totalCents).toBe(r.taxableCents + r.taxCents + r.shippingCents);
    expect(r.shippingCents).toBe(r.taxableCents >= 5000 ? 0 : 500);
    expect(r.discountCents).toBeGreaterThanOrEqual(0);
    expect(r.discountCents).toBeLessThanOrEqual(r.subtotalCents);

    r.lines.forEach((l) => {
      expect(l.lineDiscountCents).toBeGreaterThanOrEqual(0);
      expect(l.lineDiscountCents).toBeLessThanOrEqual(l.lineSubtotalCents);
      expect(l.lineTaxCents).toBeGreaterThanOrEqual(0);
    });
  });
});
