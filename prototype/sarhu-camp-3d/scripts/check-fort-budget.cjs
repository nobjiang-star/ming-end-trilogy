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
    const [THREE, { createFortificationVisuals }, { buildBattlefieldEnvironment }, { LEVEL1_CAPTURE_POINTS }] =
      await Promise.all([
        import(new URL(threeImport[1], fortUrl).href),
        import(fortUrl.href),
        import(new URL('./terrainAndProps.ts', fortUrl).href),
        import(new URL('../shared/level1Campaign.ts', fortUrl).href),
      ]);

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
    const selected = new Set(forts.hitTargets.map(target => target.fortId));
    forts.update([], points[0].fortId, selected, 9, points);
    const fort = renderStage('forts');

    for (const name of ['camps_palisades_and_forts', 'jilin_unfinished_stonework', 'act3_jilin_beacon']) {
      const object = world.getObjectByName(name);
      if (!object) throw new Error(`Missing budgeted scenery: ${name}`);
      scene.attach(object);
    }
    const beacon = scene.getObjectByName('act3_jilin_beacon');
    function campaignStage(time, act) {
      env.update(time, act);
      return { calls: renderStage(`act ${act}`), beaconVisible: beacon.visible };
    }
    return {
      sites: selected.size, points: points.length, fort,
      act2: campaignStage(9, 2), act3: campaignStage(10, 3), reset: campaignStage(0, 1),
    };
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
    const { sites, points, fort, act2, act3, reset } = await measure(page);
    assert.deepEqual(errors, [], 'Browser or shader errors: ' + errors.join('\n'));
    assert.equal(sites, 4, 'Expected four independent forts');
    assert.equal(points, 2, 'Expected two capture points');
    assert.ok(fort > 0 && fort <= 9, `Forts drew ${fort} calls (budget 9)`);
    assert.ok(act2.calls > fort && act2.calls <= 13, `Act 2 drew ${act2.calls} calls (budget 13)`);
    assert.ok(act3.calls <= 14, `Act 3 drew ${act3.calls} calls (budget 14)`);
    assert.equal(act3.calls, act2.calls + 1, 'Lighting the beacon should add one draw call');
    assert.equal(act2.beaconVisible, false);
    assert.equal(act3.beaconVisible, true);
    assert.deepEqual(reset, act2, 'Reset should extinguish the beacon and restore the pre-beacon count');
    console.log(`Fort budget passed (WebGL2 color pass): forts ${fort}/9, act 2 ${act2.calls}/13, act 3 ${act3.calls}/14, reset ${reset.calls}/13.`);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
