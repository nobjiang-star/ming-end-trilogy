import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const testsDir = path.join(projectRoot, 'tests');

function collectTestFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectTestFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.test.ts')) {
      out.push(full);
    }
  }
  return out.sort();
}

const entryPoints = collectTestFiles(testsDir);
if (entryPoints.length === 0) {
  console.error('No *.test.ts files found under tests/.');
  process.exit(1);
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sarhu-tests-'));

try {
  await esbuild.build({
    entryPoints,
    outdir: tempDir,
    outbase: testsDir,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    sourcemap: false,
    outExtension: { '.js': '.mjs' },
    logLevel: 'silent',
  });

  const compiledFiles = entryPoints.map((file) => {
    const rel = path.relative(testsDir, file).replace(/\.ts$/, '.mjs');
    return path.join(tempDir, rel);
  });

  const res = spawnSync(process.execPath, ['--test', ...compiledFiles], {
    stdio: 'inherit',
  });
  process.exitCode = res.status ?? 1;
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
