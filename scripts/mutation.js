#!/usr/bin/env node
// Ejecuta Stryker con el MISMO stryker.config.json para cada columna del informe A2.
// Uso: node scripts/mutation.js <own|model-raw|model-reviewed> [opciones extra de Stryker]
// Stryker escribe siempre en reports/stryker/latest/; al terminar, este script copia
// mutation.html y mutation.json a reports/stryker/<columna>/.
// Funciona igual en Windows, macOS y Linux (no depende de variables de entorno en línea).
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const suites = ['own', 'model-raw', 'model-reviewed'];
const suite = process.argv[2] || 'own';

if (!suites.includes(suite)) {
  console.error(`Columna inválida: "${suite}". Opciones: ${suites.join(', ')}`);
  process.exit(2);
}

const strykerDir = path.dirname(require.resolve('@stryker-mutator/core/package.json'));
const strykerBin = path.join(strykerDir, 'bin', 'stryker.js');

const result = spawnSync(process.execPath, [strykerBin, 'run', ...process.argv.slice(3)], {
  stdio: 'inherit',
  env: { ...process.env, MUTATION_SUITE: suite },
});

if (result.status !== 0) {
  process.exit(result.status === null ? 1 : result.status);
}

const latest = path.join('reports', 'stryker', 'latest');
const outDir = path.join('reports', 'stryker', suite);
fs.mkdirSync(outDir, { recursive: true });
for (const file of ['mutation.html', 'mutation.json']) {
  fs.copyFileSync(path.join(latest, file), path.join(outDir, file));
}
console.log(`Reporte copiado a ${outDir}${path.sep}`);
