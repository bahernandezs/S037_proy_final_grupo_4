/**
 * Pruebas de propiedad sobre priceCheckout (A2, sección 7).
 *
 * En vez de fijar un resultado por caso, se generan cientos de carritos y cupones
 * al azar y se comprueba que SIEMPRE se cumplan las reglas de cobro del README.
 * El oráculo son esas reglas (README, "Reglas de cobro"), no el código de
 * services/pricing.js: aquí no se reutiliza ninguna función del servicio salvo
 * la que se prueba.
 *
 * Reproducibilidad: el generador es determinista (semilla fija, sin dependencias
 * nuevas). Si una propiedad falla, el mensaje trae la semilla, el número de caso
 * y la entrada exacta para repetirlo.
 *
 * Esta carpeta no entra en la corrida de Stryker (ver jest.mutation.config.js):
 * la propiedad es una técnica aparte de las pruebas por ejemplo que se mutan.
 */
const { priceCheckout } = require('../../services/pricing');

const SEED = 20261130;
const CASES = 500;
const THRESHOLD_CENTS = 5000; // README: base >= 50 => envío 0
const FEE_CENTS = 500; // README: base < 50 => envío 5
const EPS = 1e-6;

// PRNG mulberry32: pequeño, determinista y sin dependencias.
function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rng = makeRng(SEED);
const int = (min, max) => min + Math.floor(rng() * (max - min + 1));
const pick = (list) => list[int(0, list.length - 1)];

const TAX_RATES = [0, 0.05, 0.07, 0.1, 0.125, 0.15, 0.21, 1];

function genItem() {
  // 20 % de los precios caen cerca del umbral de envío para ejercitar el borde.
  const nearThreshold = rng() < 0.2;
  const unitCents = nearThreshold ? int(THRESHOLD_CENTS - 3, THRESHOLD_CENTS + 3) : int(0, 20000);
  return {
    productId: int(1, 50),
    quantity: nearThreshold ? 1 : int(1, 6),
    unitPrice: unitCents / 100,
    taxRate: pick(TAX_RATES),
  };
}

function genCoupon(subtotalCents) {
  const kind = pick(['none', 'percent', 'fixed']);
  if (kind === 'percent') {
    return {
      type: 'percent',
      value: int(1, 100) / 100,
      minSubtotal: int(0, subtotalCents) / 100, // el mínimo siempre se cumple
    };
  }
  if (kind === 'fixed' && subtotalCents > 0) {
    return { type: 'fixed', value: int(1, subtotalCents) / 100 };
  }
  return null;
}

// README, regla 2: precio unitario al centavo × cantidad, sumado por líneas.
const subtotalCentsOf = (items) =>
  items.reduce((sum, it) => sum + Math.round(it.unitPrice * 100) * it.quantity, 0);

function genCase() {
  const items = Array.from({ length: int(1, 5) }, genItem);
  return { items, coupon: genCoupon(subtotalCentsOf(items)) };
}

const cases = Array.from({ length: CASES }, genCase);

// Ejecuta una propiedad sobre todos los casos y, si falla, dice cuál y por qué.
// Cada llamada a priceCheckout recibe una COPIA nueva de la entrada: así `input`
// queda intacto para el oráculo y se puede detectar si el servicio modificó lo recibido.
const freshCopy = (input) => JSON.parse(JSON.stringify(input));

function forAllCases(property) {
  cases.forEach((input, index) => {
    const pristine = JSON.stringify(input);
    const received = freshCopy(input);
    try {
      const out = priceCheckout(received.items, received.coupon);
      property(out, input, JSON.stringify(received) !== pristine);
    } catch (error) {
      throw new Error(
        `Propiedad violada (semilla ${SEED}, caso ${index}): ${error.message}\nEntrada: ${pristine}`
      );
    }
  });
}

const check = (condition, message) => {
  if (!condition) {
    throw new Error(message);
  }
};

describe('priceCheckout: propiedades (semilla fija, 500 casos)', () => {
  it('el subtotal es la suma de cantidad × precio unitario en centavos', () => {
    forAllCases((out, input) => {
      const expected = subtotalCentsOf(input.items);
      check(out.subtotalCents === expected, `subtotalCents ${out.subtotalCents} != ${expected}`);
    });
  });

  it('todos los montos en centavos son enteros y los montos en unidades son centavos/100', () => {
    forAllCases((out) => {
      const cents = ['subtotal', 'discount', 'taxable', 'tax', 'shipping', 'total'];
      cents.forEach((name) => {
        const value = out[`${name}Cents`];
        check(Number.isInteger(value), `${name}Cents no es entero: ${value}`);
        check(
          Math.abs(out[name] - value / 100) < EPS,
          `${name} ${out[name]} != ${name}Cents/100`
        );
      });
      out.lines.forEach((line) => {
        ['lineSubtotalCents', 'lineDiscountCents', 'lineTaxCents'].forEach((field) => {
          check(Number.isInteger(line[field]), `${field} no es entero: ${line[field]}`);
        });
      });
    });
  });

  it('el descuento por línea está entre 0 y el subtotal de la línea y suma el descuento del pedido', () => {
    forAllCases((out) => {
      let sum = 0;
      out.lines.forEach((line) => {
        check(
          line.lineDiscountCents >= 0 && line.lineDiscountCents <= line.lineSubtotalCents,
          `descuento de línea ${line.lineDiscountCents} fuera de [0, ${line.lineSubtotalCents}]`
        );
        sum += line.lineDiscountCents;
      });
      check(sum === out.discountCents, `Σ descuentos de línea ${sum} != discountCents ${out.discountCents}`);
    });
  });

  it('el descuento sigue el tipo de cupón y nunca supera el subtotal', () => {
    forAllCases((out, input) => {
      const { coupon } = input;
      check(out.discountCents >= 0 && out.discountCents <= out.subtotalCents, 'descuento fuera de [0, subtotal]');
      if (coupon === null) {
        check(out.discountCents === 0, `sin cupón el descuento debe ser 0, fue ${out.discountCents}`);
      } else if (coupon.type === 'fixed') {
        const expected = Math.round(coupon.value * 100);
        check(out.discountCents === expected, `fixed: ${out.discountCents} != ${expected}`);
      } else {
        const exact = out.subtotalCents * coupon.value;
        check(
          Math.abs(out.discountCents - exact) <= 0.5 + EPS,
          `percent: ${out.discountCents} no es el redondeo de ${exact}`
        );
      }
    });
  });

  it('el impuesto de cada línea sale de (subtotal − descuento) × tasa, al centavo, y el del pedido es la suma', () => {
    forAllCases((out) => {
      let sum = 0;
      out.lines.forEach((line) => {
        const exact = (line.lineSubtotalCents - line.lineDiscountCents) * line.taxRate;
        check(
          Math.abs(line.lineTaxCents - exact) <= 0.5 + EPS,
          `impuesto de línea ${line.lineTaxCents} no es el redondeo de ${exact}`
        );
        sum += line.lineTaxCents;
      });
      check(sum === out.taxCents, `Σ impuestos de línea ${sum} != taxCents ${out.taxCents}`);
    });
  });

  it('la base es subtotal − descuento y el envío es 0 si y solo si la base es >= 50', () => {
    forAllCases((out) => {
      check(out.taxableCents === out.subtotalCents - out.discountCents, 'taxableCents != subtotal − descuento');
      const expected = out.taxableCents >= THRESHOLD_CENTS ? 0 : FEE_CENTS;
      check(out.shippingCents === expected, `envío ${out.shippingCents} != ${expected} con base ${out.taxableCents}`);
    });
  });

  it('el total es base + impuesto + envío', () => {
    forAllCases((out) => {
      const expected = out.taxableCents + out.taxCents + out.shippingCents;
      check(out.totalCents === expected, `totalCents ${out.totalCents} != ${expected}`);
    });
  });

  it('es determinista', () => {
    forAllCases((out, input) => {
      const again = freshCopy(input);
      const second = priceCheckout(again.items, again.coupon);
      check(JSON.stringify(second) === JSON.stringify(out), 'dos llamadas con la misma entrada dieron distinto resultado');
    });
  });

  it('no modifica su entrada', () => {
    forAllCases((out, input, wasModified) => {
      check(!wasModified, 'priceCheckout cambió los items o el cupón recibidos');
    });
  });
});
