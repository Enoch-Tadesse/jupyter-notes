// Runs suite.ts in the installed VS Code, with a throwaway profile and workspace.
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'jnotes-vscode-'));
const workspace = path.join(temp, 'workspace');
fs.mkdirSync(path.join(workspace, 'sub'), { recursive: true });
fs.writeFileSync(path.join(workspace, 'sub', 'demo.ipynb'), JSON.stringify({
  cells: Array.from({ length: 60 }, (_, i) => ({
    cell_type: 'code', id: `cell-${i}`, execution_count: null, metadata: {}, outputs: [], source: [`x${i} = ${i}`],
  })),
  metadata: {}, nbformat: 4, nbformat_minor: 5,
}));

// Saved in the older format, without cell ids, and with two identical cells.
fs.writeFileSync(path.join(workspace, 'other.ipynb'), JSON.stringify({
  cells: ['plot()', 'plot()'].map((source) => ({ cell_type: 'code', execution_count: null, metadata: {}, outputs: [], source: [source] })),
  metadata: {}, nbformat: 4, nbformat_minor: 2,
}));

const command = process.env.VSCODE_COMMAND ?? 'code';
const env = { ...process.env };
for (const key of Object.keys(env)) if (key.startsWith('VSCODE_') || key === 'ELECTRON_RUN_AS_NODE') delete env[key];
const result = spawnSync(command, [
  '--verbose', // makes the `code` command wait until the window closes
  workspace,
  `--extensionDevelopmentPath=${root}`,
  `--extensionTestsPath=${path.join(root, 'out', 'vscode.test.js')}`,
  `--user-data-dir=${path.join(temp, 'user')}`,
  `--extensions-dir=${path.join(temp, 'extensions')}`,
  '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--disable-telemetry', '--disable-updates',
], { encoding: 'utf8', env, timeout: 60_000 });
// `code` does not pass on the exit code, so the suite leaves its result in a file.
const resultFile = path.join(temp, 'result.txt');
const outcome = fs.existsSync(resultFile) ? fs.readFileSync(resultFile, 'utf8') : `The suite did not finish.\n${result.error?.message ?? ''}\n${result.stderr}`;
fs.rmSync(temp, { recursive: true, force: true });
console.log(outcome);
process.exit(outcome === 'passed' ? 0 : 1);
