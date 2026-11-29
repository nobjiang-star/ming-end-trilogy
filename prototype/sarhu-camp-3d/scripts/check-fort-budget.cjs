// Start Vite dev, then run `node scripts/check-fort-budget.cjs` from the prototype.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = new URL(process.env.SARHU_URL || 'http://127.0.0.1:5173/');
base.pathname = base.pathname.replace(/\/?$/, '/');

async function measure(page) {
  // A blank page on the Vite origin gives the probe its own GL context and frame counters.
  const probe = new URL('__fort-budget__', base).href;
  await page.route(probe, route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><title>Fort draw-call budget</title><link rel="icon" href="data:,">',
  }));
  await page.goto(probe);

  return page.evaluate(async () => {
    const fortUrl = new URL('src/assets/fortificationMeshes.ts', location.href);
    const response = await fetch(fortUrl);
    const source = await response.text();
    // Resolve the same Three instance Vite served to the assets (including the optimizer hash).
    const threeImport = source.match(/import\s+\*\s+as\s+THREE\s+from\s+["']([^"']+)["']/);
    if (!response.ok || !threeImport) {
      throw new Error(`Expected a Vite dev module at ${fortUrl}. Check SARHU_URL.`);
    }
    const [THREE, { createFortificationVisuals }, { buildBattlefieldEnvironment, buildTrainingEnvironment }, { LEVEL1_CAPTURE_POINTS }, { setActiveScenario }] =
      await Promise.all([
        import(new URL(threeImport[1], fortUrl).href),
        import(fortUrl.href),
        import(new URL('./terrainAndProps.ts', fortUrl).href),
        import(new URL('../shared/level1Campaign.ts', fortUrl).href),
        import(new URL('../shared/contracts.ts', fortUrl).href),
      ]);

    const { BattleVfxManager } = await import(new URL('./vfx.ts', fortUrl).href);
    const renderer = new THREE.WebGLRenderer({ antialias: false });
    renderer.setSize(600, 420);
    renderer.shadowMap.enabled = false;
    const gl = renderer.getContext();
    if (!(gl instanceof WebGL2RenderingContext)) throw new Error('Expected WebGL2');

    const world = new THREE.Scene();
    const env = buildBattlefieldEnvironment(world);
    const forts = createFortificationVisuals('sarhu');
    const scene = new THREE.Scene();
    scene.add(forts.group);
    const camera = new THREE.OrthographicCamera(-600, 600, 550, -550, 1, 2200);
    camera.position.set(0, 800, 500);
    camera.lookAt(0, 0, 0);

    function renderStage(stage) {
      // Count every visible batch even if a scenery bounds or camera change would cull it.
      scene.traverse(object => { object.frustumCulled = false; });
      renderer.render(scene, camera);
      gl.finish();
      const error = gl.getError();
      if (error !== gl.NO_ERROR || gl.isContextLost()) {
        throw new Error(`${stage}: WebGL error ${error}, contextLost=${gl.isContextLost()}`);
      }
      return renderer.info.render.calls;
    }

    const points = LEVEL1_CAPTURE_POINTS.map((point, i) => ({
      ...point, owner: i === 0 ? 'neutral' : 'ming', progress: i === 0 ? 0.4 : 1, contested: i === 0,
    }));
    const landing = world.getObjectByName('west_bank_ford_landing');
    if (!landing?.isInstancedMesh || landing.count !== 38) throw new Error('Missing timber landing');
    const fieldworks = world.getObjectByName('open-fieldworks-wagons-ford-slope');
    if (!fieldworks?.isMesh) throw new Error('Missing open fieldworks');
    const parents = [fieldworks.parent, landing.parent];
    scene.attach(fieldworks);
    scene.attach(landing);
    const fortCalls = renderStage('wagons, stakes, breastworks, tower and timber landing');
    parents[0].attach(fieldworks);
    parents[1].attach(landing);
    const landmarks = world.getObjectByName('campaign_landmarks');
    if (!landmarks) throw new Error('Missing ground markers');
    const retired = ['camps_palisades_and_forts', 'jilin_unfinished_stonework', 'act3_jilin_beacon', 'camp_standards', 'fords_and_night_torches'];
    function checkStage(time, act) {
      env.update(time, act);
      if (retired.some(name => world.getObjectByName(name))) throw new Error(`Retired scenery in act ${act}`);
      if (!world.getObjectByName('ford_gravel_bars')) throw new Error('Missing natural ford gravel');
    }
    checkStage(9, 2);
    checkStage(10, 3);
    checkStage(0, 1);
    env.update(9, 2, points.map((p,i) => ({...p, owner:i === 0 ? 'ming' : 'neutral'})));
    scene.attach(landmarks);
    const markCalls = renderStage('ground markers');
    env.update(1, 1, points);
    if (renderStage('first order') !== 1) throw new Error('First order must show only the ford');
    env.update(0, 1, []);
    if (renderStage('empty snapshot') !== 0) throw new Error('Old markers survived a reset');
    const names = landmarks.children.map(m => m.name);
    env.group.attach(landmarks);
    env.dispose();
    forts.dispose();
    setActiveScenario('training');
    const training = buildTrainingEnvironment(world);
    const boundaryFlags = world.getObjectsByProperty('name', 'muster_boundary_flag').length;
    if (world.getObjectByName('campaign_landmarks')) throw new Error('Campaign markers leaked into training');
    if (world.getObjectByName('west_bank_ford_landing')) throw new Error('Ford landing leaked into training');
    if (world.getObjectByName('open-fieldworks-wagons-ford-slope')) throw new Error('Fieldworks leaked into training');
    training.dispose();
    const vfx = new BattleVfxManager(world);
    for (const scenario of ['sarhu', 'training']) {
      setActiveScenario(scenario);
      vfx.resetTransientState();
      for (let i = 0; i < 15; i++) {
        vfx.update(0.1, { scenario, paused: false, windSandIntensity: 0, nightTorchIntensity: 1, squads: [] });
      }
      const count = world.getObjectByName('vfx_billboard_normal').geometry.instanceCount;
      if (count !== (scenario === 'sarhu' ? 0 : 3)) throw new Error(`${scenario}: ${count} ambient particles`);
    }
    vfx.dispose();
    renderer.dispose();
    return { sites: forts.hitTargets.length, fortCalls, markCalls, names, boundaryFlags };

  });
}

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    args: process.platform === 'darwin' ? ['--use-angle=metal'] : [],
  });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', msg => {
      if (msg.type() === 'error' || /webgl.*(?:error|invalid)|shader.*error/i.test(msg.text())) {
        errors.push(msg.text());
      }
    });
    const result = await measure(page);
    assert.deepEqual(errors, [], 'Browser or shader errors: ' + errors.join('\n'));
    assert.deepEqual(result, { sites: 0, fortCalls: 2, markCalls: 1,
      names: ['cp_suzi_ford', 'cp_east_pass'], boundaryFlags: 2 });
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
