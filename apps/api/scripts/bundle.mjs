// Bundles the Lambda entry points for AWS SAM (infra/template.yaml CodeUri: apps/api/dist).
import { build } from 'esbuild';
import { mkdirSync, writeFileSync } from 'node:fs';

mkdirSync('dist', { recursive: true });
await build({
  entryPoints: { api: 'src/lambda-entry.ts' },
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  outExtension: { '.js': '.mjs' },
  outdir: 'dist',
  sourcemap: false,
  legalComments: 'none',
  // AWS SDK v3 is provided by the nodejs22.x runtime, but bundling it keeps local invokes deterministic.
  banner: { js: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);" },
  logLevel: 'warning',
});
writeFileSync('dist/package.json', JSON.stringify({ type: 'module' }) + '\n');
console.log('bundled dist/api.mjs');
