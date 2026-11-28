import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sarhu-bench-'));
const outFile = path.join(tempDir, 'bench.mjs');

const harnessSource = `
import { setActiveScenario } from './src/shared/contracts';
import { invalidateTerrainCache } from './src/sim/formations';
import { BattleSimulation } from './src/sim/simulation';
import { createSoldierRenderBuffer } from './src/engine/renderBuffer';

function runBench(scaleRatio: number, steps: number) {
  setActiveScenario('sarhu');
  invalidateTerrainCache();

  // Engage forward forces so melee + ranged + spatial grid run naturally
  const simV1 = new BattleSimulation(undefined, scaleRatio, 'sarhu', 'mass-benchmark');
  simV1.setPaused(false);
  simV1.selectAllMingSquads();
  simV1.issueCommand('ATTACK');

  const t0 = performance.now();
  let lastSnapCount = 0;
  for (let i = 0; i < steps; i++) {
    const st = simV1.step(0.05);
    lastSnapCount = st.soldiers.length;
  }
  const v1Ms = performance.now() - t0;

  const simV2 = new BattleSimulation(undefined, scaleRatio, 'sarhu', 'mass-benchmark');
  simV2.setPaused(false);
  simV2.selectAllMingSquads();
  simV2.issueCommand('ATTACK');
  const buf = createSoldierRenderBuffer(scaleRatio >= 2.5 ? 8192 : 2600);

  const t1 = performance.now();
  for (let i = 0; i < steps; i++) {
    simV2.stepOnly(0.05);
    simV2.packRenderBuffer(buf);
  }
  const meta = simV2.getMetaStateWithoutSoldiers();
  const v2Ms = performance.now() - t1;

  return {
    scaleRatio,
    steps,
    soldiers: lastSnapCount,
    v2PackedCount: buf.count,
    v1TotalMs: Number(v1Ms.toFixed(2)),
    v1PerStepMs: Number((v1Ms / steps).toFixed(3)),
    v2TotalMs: Number(v2Ms.toFixed(2)),
    v2PerStepMs: Number((v2Ms / steps).toFixed(3)),
    speedupPct: Number((((v1Ms - v2Ms) / Math.max(0.001, v1Ms)) * 100).toFixed(1)),
    jinKillsV2: meta.jinKills,
  };
}

const results = [
  runBench(0.5, 300),
  runBench(1.0, 300),
  runBench(3.0, 200),
];
console.log(JSON.stringify({ benchmark: 'step()+getState vs stepOnly()+packRenderBuffer', results }, null, 2));
`;

try {
  await esbuild.build({
    stdin: {
      contents: harnessSource,
      resolveDir: projectRoot,
      loader: 'ts',
    },
    outfile: outFile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    sourcemap: false,
    logLevel: 'silent',
  });

  const res = spawnSync(process.execPath, [outFile], {
    stdio: 'inherit',
  });
  process.exitCode = res.status ?? 1;
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
