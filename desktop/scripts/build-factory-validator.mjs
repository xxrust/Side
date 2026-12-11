import {build} from 'esbuild';
await build({entryPoints: [new URL('./factory-release-validator-entry.mjs', import.meta.url).pathname],
  outfile: new URL('./factory-release-validator.mjs', import.meta.url).pathname,
  bundle: true, platform: 'node', format: 'esm', target: 'node20', minify: true, legalComments: 'none'});
