import { cpSync, readdirSync } from 'node:fs';
import { build, context } from 'esbuild';

const common = { bundle: true, platform: 'node', format: 'cjs', target: 'node20', external: ['vscode'], logLevel: 'info' };
const targets = [
  { ...common, entryPoints: ['src/extension.ts'], outfile: 'dist/extension.js', sourcemap: true },
  { ...common, entryPoints: { 'unit.test': 'test/unit.test.ts', 'vscode.test': 'test/vscode/suite.ts' }, outdir: 'out' },
];

// The preview loads KaTeX's stylesheet and fonts from disk, so math works offline.
cpSync('node_modules/katex/dist/katex.min.css', 'dist/katex/katex.min.css');
for (const font of readdirSync('node_modules/katex/dist/fonts')) {
  if (font.endsWith('.woff2')) cpSync(`node_modules/katex/dist/fonts/${font}`, `dist/katex/fonts/${font}`);
}

if (process.argv.includes('--watch')) {
  await (await context(targets[0])).watch();
} else {
  await Promise.all(targets.map((t) => build(t)));
}
