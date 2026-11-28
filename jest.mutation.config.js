// Configuración de Jest que usa Stryker (ver stryker.config.json).
// La variable MUTATION_SUITE elige QUÉ pruebas corre cada columna del informe A2,
// de modo que las tres columnas comparten el mismo archivo de Stryker, los mismos
// operadores y el mismo alcance (services/pricing.js).
//
// Se usa el testMatch POR DEFECTO de Jest (el mismo de `npm test`) y se filtra con
// testPathIgnorePatterns, para que la selección funcione igual en Windows y en Linux.
// tests/property/ queda fuera de las tres columnas: la propiedad es otra técnica (sección 7)
// y así las columnas comparan solo pruebas por ejemplo.
const ignoreBySuite = {
  own: ['/node_modules/', '/tests-model/', '/tests/property/'],
  'model-raw': ['/node_modules/', '/tests/', '/tests-model/reviewed/'],
  'model-reviewed': ['/node_modules/', '/tests/', '/tests-model/raw/'],
};

const name = process.env.MUTATION_SUITE || 'own';
if (!ignoreBySuite[name]) {
  throw new Error(
    `MUTATION_SUITE inválida: "${name}". Opciones: ${Object.keys(ignoreBySuite).join(', ')}`
  );
}

module.exports = {
  testEnvironment: 'node',
  testPathIgnorePatterns: ignoreBySuite[name],
};
