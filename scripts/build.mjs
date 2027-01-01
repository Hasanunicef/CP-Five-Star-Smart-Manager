#!/usr/bin/env node
/**
 * Zero-dependency single-file builder for CP Five Star Smart Manager.
 * Assembles src/ modules cleanly into standalone index.html so the app works
 * directly in any browser, offline as a PWA, and on GitHub Pages.
 *
 * Usage:
 *   node scripts/build.mjs          # Writes index.html
 *   node scripts/build.mjs --check  # Exits 1 if index.html is out of sync
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

/**
 * Strips top-level ES module import lines and `export ` prefixes so pure
 * testable modules under src/ can be concatenated cleanly into a classic
 * inline <script> (required for file:// and single-file staff HTML export).
 */
function unwrapModule(source) {
  return source
    .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*\n?/gm, '')
    .replace(/^export\s+(?=(const|let|function|class|async\s+function)\b)/gm, '')
    .trimEnd();
}

export function buildHtml() {
  const template = read('src/template.html');
  const css = read('src/styles/app.css').trimEnd();
  const parts = [
    read('src/data/seed.js'),
    read('src/data/constants.js'),
    read('src/lib/utils.js'),
    read('src/lib/calc.js'),
    read('src/lib/pos.js'),
    read('src/lib/cloud.js'),
    read('src/views/pos.js'),
    read('src/views/admin.js'),
    read('src/app.js')
  ].map(unwrapModule);

  const bundle = parts.join('\n');
  if (!template.includes('/*__APP_CSS__*/') || !template.includes('/*__APP_JS__*/')) {
    throw new Error('src/template.html is missing required build placeholders.');
  }
  return template
    .replace('/*__APP_CSS__*/', () => css)
    .replace('/*__APP_JS__*/', () => bundle);
}

const outPath = path.join(ROOT, 'index.html');
const built = buildHtml();

if (process.argv.includes('--check')) {
  const current = fs.existsSync(outPath) ? fs.readFileSync(outPath, 'utf8').replace(/\r\n/g, '\n') : '';
  if (current !== built) {
    console.error('index.html is out of sync with src/. Run `npm run build` and commit the result.');
    process.exit(1);
  }
  console.log(`OK: index.html matches src/ (${Buffer.byteLength(built, 'utf8')} bytes).`);
} else {
  fs.writeFileSync(outPath, built, 'utf8');
  console.log(`Built index.html (${Buffer.byteLength(built, 'utf8')} bytes).`);
}
