import esbuild from 'esbuild';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
const root = path.resolve(' /workspace/ming-end-main/prototype/sarhu-camp-3d'.trim());
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pine-'));
const entry = path.join(dir, 'c.ts');
fs.writeFileSync(entry, `
import * as THREE from 'three';
import { buildSarhuStage2Scenery } from '${root}/src/assets/terrainAndProps.ts';
import { setActiveScenario } from '${root}/src/shared/contracts.ts';
import type { AssetTextureSet, PbrTextureMaps } from '${root}/src/assets/textures.ts';
function makeDummyTexture(): any {
  const tex = new THREE.DataTexture(new Uint8Array([180,180,180,255]),1,1); tex.needsUpdate=true; return tex;
}
function makeDummyPbr(): PbrTextureMaps { return { map: makeDummyTexture(), bumpMap: makeDummyTexture(), roughnessMap: makeDummyTexture() }; }
function makeMock(): AssetTextureSet {
  return {
    mingArmor: makeDummyPbr(), mingCloth: makeDummyPbr(), jinArmor: makeDummyPbr(), darkIron: makeDummyPbr(),
    woodBark: makeDummyPbr(), woodPolished: makeDummyPbr(), canvasTent: makeDummyPbr(), leather: makeDummyPbr(),
    terrainDiffuse: makeDummyTexture(), terrainBump: makeDummyTexture(), terrainRoughness: makeDummyTexture(),
    gneissRock: makeDummyPbr(), riverCobble: makeDummyPbr(), earlySpringOakTwigs: makeDummyTexture(),
    dryGrassTuft: makeDummyTexture(), deciduousFoliage: makeDummyTexture(), pineFoliage: makeDummyTexture(),
    smokeSprite: makeDummyTexture(), glowSprite: makeDummyTexture(), withdrawRibbon: makeDummyTexture(),
  };
}
function rng(seed:number){ let s=seed>>>0; return ()=>{ s=(s*1664525+1013904223)>>>0; return s/0x100000000; }; }
setActiveScenario('sarhu');
const g = buildSarhuStage2Scenery(makeMock(), rng(16190414));
const oak = g.getObjectByName('sarhu_early_spring_oak_trunks') as any;
const pine = g.getObjectByName('sarhu_early_spring_pine_trunks') as any;
const share = pine.count / (oak.count + pine.count);
console.log(JSON.stringify({ oak: oak.count, pine: pine.count, evergreenShare: Number(share.toFixed(4)) }));
`);
await esbuild.build({
  entryPoints:[entry],
  outfile: path.join(dir,'c.mjs'),
  bundle:true,
  platform:'node',
  format:'esm',
  target:'node22',
  absWorkingDir: root,
  logLevel:'silent',
});
const r = spawnSync(process.execPath, [path.join(dir,'c.mjs')], { encoding:'utf8', cwd: root });
process.stdout.write(r.stdout || '');
process.stderr.write(r.stderr || '');
process.exit(r.status ?? 1);
