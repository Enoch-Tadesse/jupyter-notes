import { build, context } from 'esbuild';

const common = { bundle: true, platform: 'node', format: 'cjs', target: 'node20', external: ['vscode'], logLevel: 'info' };
const targets = [
  { ...common, entryPoints: ['src/extension.ts'], outfile: 'dist/extension.js', sourcemap: true },
  { ...common, entryPoints: { 'unit.test': 'test/unit.test.ts', 'vscode.test': 'test/vscode/suite.ts' }, outdir: 'out' },
];

if (process.argv.includes('--watch')) {
  await (await context(targets[0])).watch();
} else {
  await Promise.all(targets.map((t) => build(t)));
}
