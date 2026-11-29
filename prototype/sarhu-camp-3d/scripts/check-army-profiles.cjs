// Start Vite dev first. PLAYWRIGHT_MODULE, CHROME_PATH and SARHU_URL are optional.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');

async function probe(page) {
  const url = new URL('__army_profiles__', process.env.SARHU_URL || 'http://127.0.0.1:5173/').href;
  await page.route(url, route => route.fulfill({ contentType: 'text/html', body: '<link rel="icon" href="data:,">' }));
  await page.goto(url);
  return page.evaluate(async () => {
    const moduleUrl = new URL('src/assets/instancedArmy.ts', location.href);
    const source = await (await fetch(moduleUrl)).text();
    const threePath = source.match(/import\s+\*\s+as\s+THREE\s+from\s+["']([^"']+)["']/)?.[1];
    if (!threePath) throw new Error('Expected a Vite dev server at SARHU_URL');
    const [THREE, { InstancedArmyRenderer }, { getAssetTextures }, rb] = await Promise.all([
      import(new URL(threePath, moduleUrl)), import(moduleUrl), import(new URL('./textures.ts', moduleUrl)),
      import(new URL('../engine/renderBuffer.ts', moduleUrl)),
    ]);
    const check = (condition, message) => { if (!condition) throw new Error(message); };
    const scene = new THREE.Scene();
    const renderer = new THREE.WebGLRenderer();
    renderer.setSize(360, 180);
    const gl = renderer.getContext();
    const camera = new THREE.OrthographicCamera(-15, 15, 8, -8, .1, 200);
    camera.position.set(0, 7, 18);
    camera.lookAt(0, 0, 0);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x999999, 2));
    const army = new InstancedArmyRenderer(getAssetTextures(1), 'sarhu');
    scene.add(army.group);
    army.setCastShadow(true); // disable contact shadow batches, keep shadow maps off
    const buf = rb.createSoldierRenderBuffer();
    const types = [1, 0, 2, 3, 4, 5, 6, 7, 4, 6, 7];
    function populate() {
      buf.count = types.length;
      types.forEach((type, i) => {
        buf.soldierIndices[i] = i;
        buf.floats.set([i - 5, 0, 0, 0, .2, 0], i * rb.SOLDIER_FLOAT_STRIDE);
        buf.flags[i] = rb.encodeSoldierFlags(type, 0, true, type >= 4 && type <= 6 ? 'laterjin' : 'ming', i >= 8 ? 1 : 0);
      });
      army.updateFromBuffer(buf);
    }
    const slots = () => army.group.children.filter(m => m.name.startsWith('army_vat_'));
    const standard = () => army.group.getObjectByName('campaign_qianzong_standard');
    const draw = () => {
      renderer.render(scene, camera);
      gl.finish();
      check(gl.getError() === gl.NO_ERROR && !gl.isContextLost(), 'WebGL failure');
      return renderer.info.render.calls;
    };
    function verifyCampaign() {
      populate();
      const vats = slots();
      check(vats.length === 10 && vats.every(m => m.count > 0), 'Missing campaign VAT slot');
      const archer = vats.find(m => m.name === 'army_vat_ming_archer_w0');
      const anim = archer.geometry.getAttribute('aVatAnim');
      check(archer.count === 2 && anim.getX(0) === 0 && anim.getX(1) === 20, 'Ming weapon bank selection');
      // Verify the actual texture has bow-only and saber-only vertices and a shared body.
      const shader = { uniforms: {}, vertexShader: '', fragmentShader: '' };
      archer.material.onBeforeCompile(shader, renderer);
      const texture = shader.uniforms.uVatPosTex.value.image;
      const offset = 4 * texture.width * shader.uniforms.uVatRowsPerFrame.value * 20;
      const categories = [0, 0, 0, 0];
      for (let v = 0; v < archer.geometry.getAttribute('position').count; v++) {
        const w = v * 4 + 3;
        categories[texture.data[w] + 2 * texture.data[offset + w]]++;
      }
      check(categories[1] && categories[2] && categories[3] && !categories[0], 'Bow/saber geometry visibility');
      check(army.group.children.filter(m => m.name === 'campaign_qianzong_standard').length === 1 && standard().visible, 'Missing unique standard');
      standard().geometry.computeBoundingBox();
      check(standard().geometry.boundingBox.max.y >= 3.8, 'Missing projecting standard spearhead');
      const finish = vats.find(m => m.name === 'army_vat_ming_spearman_w0').geometry.getAttribute('aRoughMetal');
      const finishes = new Set();
      for (let i = 0; i < finish.count; i++) finishes.add(`${finish.getX(i).toFixed(2)}/${finish.getY(i).toFixed(2)}`);
      check(['0.32/0.78', '0.57/0.62', '0.94/0.00'].every(f => finishes.has(f)), 'Lost blade, armour or cloth VAT finish');
      const withStandard = draw();
      check(withStandard === 11, `Expected 10 VAT + 1 standard, got ${withStandard}`);
      buf.flags[7] = rb.encodeSoldierFlags(7, 0, true, 'ming', 1);
      army.updateFromBuffer(buf);
      check(archer.count === 2 && anim.getX(0) === 20, 'Live bow-to-saber switch');
      buf.flags[7] = rb.encodeSoldierFlags(7, 0, true, 'ming', 0);
      army.updateFromBuffer(buf);
      check(anim.getX(0) === 0, 'Live saber-to-bow switch');
      const before = standard().position.x;
      buf.floats[0] += 2;
      army.updateFromBuffer(buf);
      check(Math.abs(standard().position.x - before - 2) < 1e-5, 'Standard did not follow its owner');
      army.updateFromBuffer(buf, 0);
      check(!standard().visible, 'Hidden bearer still has flag');
      buf.flags[0] = rb.encodeSoldierFlags(1, 9, false, 'ming');
      army.updateFromBuffer(buf);
      check(!standard().visible, 'Dead bearer still has flag');
      const vatCalls = draw();
      check(vatCalls === 10, `Campaign VAT draw calls: ${vatCalls}`);
      const snapshot = { id: 'ming-shield-1-s1', unitType: 'ming_shield_guard', faction: 'ming', alive: true, anim: 'idle', animTime: 0, facing: 0, x: 2, y: 0, z: 0 };
      const bystander = { ...snapshot, id: 'ming-shield-1-s2', x: 8 };
      army.update([bystander, snapshot], null);
      check(standard().visible && Math.abs(standard().position.x - 2) < .5, 'Reordered snapshot bearer');
      army.update([bystander], null);
      check(!standard().visible, 'Missing snapshot bearer leaves a flag');
      const triangles = vats.map(m => m.geometry.getAttribute('position').count / 3);
      vats.forEach((m, i) => check(triangles[i] < (m.name.includes('cavalry') ? 1000 : 700), `Triangle budget: ${m.name} ${triangles[i]}`));
      return { vatCalls, withStandard, triangles };
    }
    const campaign = verifyCampaign();
    const campaignBody = slots()[0].geometry.getAttribute('position').count;
    army.setScenario('training');
    check(!standard() && slots().every(m => m.count === 0), 'Stale campaign renderables');
    populate();
    check(slots().length === 11 && slots().every(m => m.count === 1), 'Training weapon slots');
    check(slots()[0].geometry.getAttribute('position').count !== campaignBody, 'Same geometry in both profiles');
    const trainingCalls = draw();
    check(trainingCalls === 11, `Training VAT draw calls: ${trainingCalls}`);
    army.setScenario('sarhu');
    const reset = verifyCampaign();
    populate();
    const sun = new THREE.DirectionalLight();
    sun.position.set(0, 10, 5);
    sun.castShadow = true;
    scene.add(sun);
    renderer.shadowMap.enabled = true;
    draw(); // exercise the packed saber's depth shader on the ultra shadow path
    army.resetTransientState();
    check(!standard().visible, 'Standard retained at reset');
    army.dispose();
    const vfxUrl = new URL('./vfx.ts', moduleUrl);
    const vfxSource = await (await fetch(vfxUrl)).text();
    // Use the Vite graph's exact URL, including any HMR timestamp on its scenario singleton.
    const contractsPath = vfxSource.match(/from\s+["']([^"']*\/shared\/contracts\.ts[^"']*)["']/)?.[1];
    check(contractsPath, 'Missing VFX scenario module');
    const { BattleVfxManager } = await import(vfxUrl);
    const { setActiveScenario, sampleTerrainHeight, sampleHunRiverCenterZ, WORLD } = await import(new URL(contractsPath, vfxUrl));
    const vfx = new BattleVfxManager(scene);
    const overlays = scene.getObjectByName('vfx_squad_overlays_batched').geometry;
    const smoke = scene.getObjectByName('vfx_billboard_normal').geometry;
    const state = { scenario: 'sarhu', paused: true, windSandIntensity: 0, nightTorchIntensity: 0, squads: [] };
    const tick = () => vfx.update(.1, state);
    const sq = { id: 'test', aliveCount: 120, faction: 'ming', isVanguardPlayer: true, centerX: 0, centerY: 0, centerZ: 0,
      targetX: 0, targetZ: 0, facing: .6, cohesion: 1, orderState: 'STEADY', command: 'HOLD_FORMATION',
      formationShape: 'special', unitType: 'ming_matchlock', selected: false };
    state.squads = [sq];
    function edges(selected, hover) {
      sq.selected = selected;
      vfx.setHoveredSquad(hover ? sq.id : null);
      tick();
      return overlays.drawRange.count;
    }
    setActiveScenario('sarhu');
    check(edges(false, false) === 0, 'Campaign idle formation drew a perimeter');
    for (const [sel, hover] of [[true, false], [false, true], [true, true]]) {
      check(edges(sel, hover) === 8, 'Expected exactly four selected/hovered campaign strokes');
      const pos = overlays.getAttribute('position');
      for (let i = 0; i < 8; i += 2) {
        const length = Math.hypot(pos.getX(i) - pos.getX(i + 1), pos.getZ(i) - pos.getZ(i + 1));
        check(length >= 1 && length < 2.71, 'Formation stroke longer than a short edge');
      }
    }
    draw();
    sq.targetX = 20;
    sq.command = 'MOVE';
    check(edges(true, false) > 8, 'Selected movement route missing');
    sq.command = 'HOLD_FORMATION';
    const ground = WORLD.campCenter;
    function event(type, x, z) {
      vfx.resetTransientState();
      vfx.spawnFromEvents([{ type, x, y: sampleTerrainHeight(x, z) + 1.3, z, targetX: x + 10, targetZ: z, fireMode: 'SALVO_FIRE', count: 50 }]);
      tick();
      return smoke.instanceCount;
    }
    check(event('matchlock_volley', ground.x, ground.z) === 36, 'Campaign smoke exceeded or underused salvo budget');
    for (let i = 0; i < 22; i++) tick();
    check(smoke.instanceCount === 36, 'Smoke wall disappeared before four seconds');
    for (let i = 0; i < 28; i++) tick();
    check(smoke.instanceCount <= 12 && smoke.instanceCount > 0, 'Expected drifting smoke at five seconds');
    for (let i = 0; i < 12; i++) tick();
    check(smoke.instanceCount === 0, 'Smoke wall survived beyond six seconds');
    const dryDust = event('cavalry_charge', ground.x, ground.z);
    check(dryDust === 6, 'Missing dry hoof trail');
    const trail = smoke.getAttribute('aPosScale');
    for (let i = 0; i < dryDust; i++) {
      check(trail.getX(i) < ground.x && Math.abs(trail.getZ(i) - ground.z) < 1.2, 'Dust outside hoof trail');
    }
    check(event('cavalry_charge', 0, sampleHunRiverCenterZ(0)) === 0, 'Dust in the river');
    state.scenario = 'training';
    setActiveScenario('training');
    const trainingIdle = edges(false, false);
    check(trainingIdle > 8 && edges(true, true) > trainingIdle, 'Lost training rings');
    check(event('matchlock_volley', 0, 0) === 36, 'Training salvo count changed');
    for (let i = 0; i < 22; i++) tick();
    check(smoke.instanceCount === 36, 'Training smoke acquired campaign lifetimes');
    vfx.dispose();
    renderer.dispose();
    return { campaign, trainingCalls, resetCalls: reset.vatCalls, trainingIdleVertices: trainingIdle, campaignSelectedVertices: 8, dryDust };
  });
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: process.platform === 'darwin' ? ['--use-angle=metal'] : [] });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
    const result = await probe(page);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify(result));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
