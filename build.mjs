import { cpSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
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
  const [extension] = await Promise.all(targets.map((t) => build({ ...t, metafile: true })));
  writeNotices(Object.keys(extension.metafile.inputs));
}

/** The licenses of the bundled libraries ask that their text comes along. */
function writeNotices(inputs) {
  const folders = new Set(inputs.map((file) => /^.*node_modules\/(@[^/]+\/)?[^/]+/.exec(file)?.[0]).filter(Boolean));
  const notices = [...folders].sort().map((folder) => {
    const { name, version, license } = JSON.parse(readFileSync(`${folder}/package.json`, 'utf8'));
    const file = readdirSync(folder).find((f) => /^licen[cs]e/i.test(f));
    if (!file) throw new Error(`${name} has no license file`);
    return `${name} ${version} (${license})\n\n${readFileSync(`${folder}/${file}`, 'utf8').trim()}\n`;
  });
  writeFileSync('dist/THIRD-PARTY-NOTICES.txt', `Jupyter Notes includes these libraries.\n\n${notices.join(`\n${'-'.repeat(72)}\n\n`)}`);
}
