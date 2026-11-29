// Run against Vite or a local production build. Uses an existing Playwright installation.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const base = process.env.SARHU_URL || 'http://127.0.0.1:5173/';
const action = name => `[data-action="${name}"]`;

const evidence = { samples: [], checks: [], stages: [] };
async function sampleFrames(page, phase) {
  const result = await page.evaluate(async () => {
    const canvas = document.getElementById('scene-canvas');
    const gl = canvas.getContext('webgl2');
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    // Mark animation intervals that actually submit instanced geometry on this scene context.
    const names = ['drawElementsInstanced', 'drawArraysInstanced'];
    let dirty = false;
    const saved = names.map(name => Object.getOwnPropertyDescriptor(gl, name));
    const times = [];
    const begin = performance.now();
    try {
      for (const name of names) {
        const original = gl[name];
        gl[name] = function(...args) {
          if (args[name === 'drawElementsInstanced' ? 4 : 3] > 0) dirty = true;
          return original.apply(this, args);
        };
      }
      await new Promise(resolve => {
        function tick(now) {
          if (dirty) times.push(now);
          dirty = false;
          if (now - begin >= 6000) resolve(); else requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      });
    } finally {
      names.forEach((name, i) => { if (saved[i]) Object.defineProperty(gl, name, saved[i]); else delete gl[name]; });
    }
    const elapsed = performance.now() - begin;
    const intervals = times.slice(1).map((t, i) => t - times[i]).sort((a,b) => a-b);
    return {gpu, frames:times.length, seconds:elapsed/1000, fps:times.length*1000/elapsed,
      p95ms:intervals[Math.ceil(intervals.length*.95)-1], buffer:[gl.drawingBufferWidth, gl.drawingBufferHeight],
      ...window.__SARHU_DEMO__.getRenderStats(), simMode:window.__SARHU_DEMO__.getSimMode()};
  });
  evidence.samples.push({ ...page.viewportSize(), phase, ...result });
  console.log('3D sample', JSON.stringify(evidence.samples.at(-1)));
  assert.ok(result.frames >= 2, 'scene must submit multiple instanced 3D frames');
}
function saveResults() {
  if (!process.env.SARHU_QA_JSON) return;
  fs.writeFileSync(process.env.SARHU_QA_JSON, JSON.stringify(evidence, null, 2));
}
async function capture(page, phase) {
  if (!process.env.SARHU_SCREENSHOTS) return;
  const {width,height} = page.viewportSize();
  fs.mkdirSync(process.env.SARHU_SCREENSHOTS, {recursive:true});
  await page.screenshot({path:path.join(process.env.SARHU_SCREENSHOTS, `${width}x${height}-${phase}.jpg`), quality:85});
}
async function checkHud(page) {
  const overlaps = await page.evaluate(() => {
    const panels = ['topbar', 'objectives-bar', 'squad-rail', 'selection-card', 'command-dock', 'minimap-panel', 'report-scroll'];
    const collisions = [];
    for (const [i, name] of panels.entries()) {
      const a = document.querySelector(`.hud-${name}`).getBoundingClientRect();
      if (!a.width || !a.height) continue;
      for (const other of panels.slice(i + 1)) {
        const b = document.querySelector(`.hud-${other}`).getBoundingClientRect();
        if (b.width && b.height && Math.min(a.right,b.right) > Math.max(a.left,b.left) && Math.min(a.bottom,b.bottom) > Math.max(a.top,b.top)) collisions.push([name, other]);
      }
    }
    return collisions;
  });
  assert.deepEqual(overlaps, []);
}
async function checkReport(page, phase) {
  const scroll = page.locator('.hud-report-scroll');
  const toggle = scroll.locator('.scroll-toggle');
  const original = await scroll.evaluate(el => el.classList.contains('collapsed'));
  for (let n = 0; n < 2; n++) {
    await toggle.click();
    await page.waitForFunction(collapsed => document.querySelector('.hud-report-scroll').classList.contains('collapsed') === collapsed, n === 0 ? !original : original);
    const violations = await scroll.evaluate(el => [...el.querySelectorAll('.scroll-body, .scroll-body *')]
      .filter(node => node.clientWidth && node.scrollWidth > node.clientWidth + 1)
      .map(node => ({element: node.className, overflow: node.scrollWidth - node.clientWidth})));
    assert.deepEqual(violations, [], `${phase}: horizontal scroll overflow`);
    await checkHud(page);
    if (n === Number(!original)) await capture(page, `${phase}-report-open`);
  }
}
async function photograph(page, phase, pose) {
  await page.evaluate(args => window.__SARHU_DEMO__.setCamera(...args), pose);
  await page.waitForTimeout(200);
  await capture(page, phase);
}
async function checkContext(page) {
  assert.equal(await page.evaluate(() => {
    const canvas = document.getElementById('scene-canvas');
    const gl = canvas?.getContext('webgl2');
    return gl && !gl.isContextLost() && gl.getError() === gl.NO_ERROR;
  }), true);
}
// Only observe snapshots. All selection, orders, camera positioning and speed changes use the HUD.
async function readBattle(page) {
  return page.evaluate(() => {
    const s = window.__SARHU_DEMO__?.getState();
    if (!s) return null;
    return {
      time: Math.round(s.timeSec), act: s.campaignAct, outcome: s.outcome,
      objectives: s.objectives, points: s.capturePoints, evacuated: s.evacuatedSoldiers,
      evacuatedSquads: s.evacuatedSquads, strength: s.mingInitial, jin: s.jinInitial, jinAlive: s.jinAlive, jinKills: s.jinKills, wave: s.waveIndex,
      squads: s.squads.filter(q => q.faction === 'ming' && q.isVanguardPlayer).map(q => ({
        id: q.id, x: Math.round(q.centerX), z: Math.round(q.centerZ), command: q.command,
        enemy: q.attackTargetSquadId,
        initial: q.initialCount, selected: q.selected, alive: q.aliveCount, evacuated: q.evacuated,
        target: [Math.round(q.targetX), Math.round(q.targetZ)],
      })),
    };
  });
}
async function selectForce(page) {
  await page.locator(action('select-all')).click();
  await page.waitForFunction(() => {
    const force = window.__SARHU_DEMO__.getState().squads.filter(q =>
      q.faction === 'ming' && q.isVanguardPlayer && q.aliveCount && !q.evacuated);
    return force.length > 0 && force.every(q => q.selected);
  });
  return (await readBattle(page)).squads.filter(q => q.selected);
}
async function record(page, phase) {
  const state = await readBattle(page);
  const {width, height} = page.viewportSize();
  console.log(`${width}×${height} ${phase}`, JSON.stringify(state));
  evidence.stages.push({width,height,phase,state});
  await capture(page, phase);
  return state;
}
async function closeAct(page, number) {
  const title = page.locator('.cutscene-act-title').filter({hasText:['强渡浑河','先锋抢关','烽火惊变'][number - 1]});
  await title.waitFor({timeout:600000});
  assert.equal((await readBattle(page)).act, number);
  {
    await page.waitForFunction(() => document.querySelector('.cutscene-original')?.naturalWidth > 0);
    await capture(page, `act-${number}-original`);
    await page.keyboard.press('Space');
  }
  await page.keyboard.press('Escape');
  await page.locator('.cutscene-overlay').waitFor({state:'detached'});
}
async function groundOrder(page, id) {
  const squads = await selectForce(page);
  const snapshot = await readBattle(page);
  const point = snapshot.points.find(p => p.id === id);
  assert.ok(point, `missing ground objective ${id}`);
  await page.locator(`button[data-point="${id}"]`).click();
  // Let the HUD camera finish its pan, then issue the order through the terrain hit test.
  await page.waitForTimeout(1800);
  const canvas = page.locator('#scene-canvas');
  const box = await canvas.boundingBox();
  await canvas.click({button:'right', modifiers:['Alt'], position:{x:box.width / 2, y:box.height / 2}});
  await page.waitForFunction(ids => {
    const force = window.__SARHU_DEMO__.getState().squads.filter(q => ids.includes(q.id));
    return force.every(q => q.command === 'MOVE');
  }, squads.map(q => q.id), {timeout:10000});
  const moving = (await readBattle(page)).squads.filter(q => q.selected);
  // The company assigned to the centre can change as units reach the ford in different orders.
  assert.ok(moving.some(q => Math.hypot(q.target[0]-point.x,q.target[1]-point.z) < 20), 'formation target at ground cursor');
  if (id === 'cp_east_pass') return;
  await page.locator('[data-cmd="CHARGE"]').click();
  await page.waitForFunction(ids => {
    const force = window.__SARHU_DEMO__.getState().squads.filter(q => ids.includes(q.id));
    return force.length === ids.length && force.some(q => q.command === 'CHARGE') &&
      force.every(q => !q.attackTargetSquadId && q.command ===
        (['ming_archer', 'ming_matchlock', 'ming_wagon_artillery'].includes(q.unitType) ? 'MOVE' : 'CHARGE'));
  }, squads.map(q => q.id), {timeout:10000});
  console.log(`${page.viewportSize().width} ${point.name} 全队地面加速`, JSON.stringify((await readBattle(page)).squads));
}
async function countCrossing(page, initial) {
  // Use the same riverbanks as the running checkout; apply the geometry only to observed positions.
  const source = require('esbuild').buildSync({
    stdin:{contents:`export { getMapRegion, isDeepWater } from './src/shared/contracts'`, resolveDir:path.resolve(__dirname, '..')},
    bundle:true, format:'esm', platform:'node', write:false,
  }).outputFiles[0].text;
  const terrain = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  const ids = initial.squads.map(q => q.id);
  const deadline = Date.now() + 90000;
  let result;
  do {
    const {time, soldiers} = await page.evaluate(ids => {
      const state = window.__SARHU_DEMO__.getState();
      return {time:state.timeSec, soldiers:state.soldiers.filter(s => ids.includes(s.squadId)).map(s => [s.x,s.z,s.alive])};
    }, ids);
    const east = soldiers.filter(([x,z,alive]) => alive && terrain.getMapRegion(x,z) === 'east_peninsula' && !terrain.isDeepWater(x,z)).length;
    result = {east, expected:initial.strength, observed:soldiers.length, time:Math.round(time)};
    if (east >= 60 || time >= 150) break;
    await page.waitForTimeout(750);
  } while (Date.now() < deadline);
  return result;
}
async function campaign(page) {
  await page.goto(base + '?tier=standard');
  await page.locator(action('start-campaign')).click();
  await closeAct(page, 1);
  const initial = await record(page, '02-west-bank');
  await sampleFrames(page, 'opening');
  await checkReport(page, 'opening');
  if (process.env.SARHU_SCREENSHOTS) {
    await photograph(page, 'west-wagons', [-276,38,32,-.85,.45]);
    await photograph(page, 'timber-landing', [-176,36,48,-.7,.47]);
    await photograph(page, 'east-fieldworks', [40,65,52,-.7,.48]);
  }
  assert.equal(initial.strength, 400);
  assert.equal(initial.jin, 260);
  assert.deepEqual(initial.squads.map(q => q.initial).sort((a,b) => a-b), [80,100,100,120]);
  assert.match(initial.objectives[0].title + initial.objectives[0].detail, /接应/);
  const speed = page.locator(action('sim-speed'));
  for (let i = 0; i < 3 && (await speed.textContent()).trim() !== '4×'; i++) {
    const old = await speed.textContent();
    await speed.click();
    await page.waitForFunction(old => document.querySelector('[data-action="sim-speed"]').textContent !== old, old);
  }
  assert.equal((await speed.textContent()).trim(), '4×');
  await groundOrder(page, 'cp_suzi_ford');
  await closeAct(page, 2);
  const across = await record(page, '03-beachhead-and-reserves');
  assert.equal(across.objectives[0].status, 'done');
  assert.equal(across.strength, 1000);
  const reserve = across.squads.filter(q => !initial.squads.some(p => p.id === q.id));
  assert.equal(reserve.length, 4);
  assert.deepEqual(reserve.map(q=>q.initial).sort((a,b)=>a-b),[100,150,150,200]);
  const crossing = await countCrossing(page, initial);
  console.log(`${page.viewportSize().width} 先遣逐兵渡河`, JSON.stringify(crossing));
  assert.match(across.objectives[1].title + across.objectives[1].detail, /集结/);
  await page.locator(action('tactical-map')).click();
  const routeWidth = await page.waitForFunction(() => document.querySelector('.tactical-map-body img')?.naturalWidth);
  console.log(`${page.viewportSize().width} 路线图 naturalWidth=${await routeWidth.jsonValue()}`);
  await capture(page, '04-route');
  await page.keyboard.press('Escape');
  await page.locator('.tactical-map-overlay').waitFor({state:'detached'});
  await checkReport(page, 'second-act');
  await groundOrder(page, 'cp_east_pass');
  await sampleFrames(page, 'east-slope-approach');
  await page.waitForFunction(() => window.__SARHU_DEMO__.getState().jinKills >= 150, null, {timeout:450000});
  await record(page, 'east-battle');
  if (process.env.SARHU_SCREENSHOTS) {
    const event = await page.waitForFunction(() => {
      const s = window.__SARHU_DEMO__.getState();
      return s.events.find(e => e.type === 'matchlock_volley') || (s.campaignAct === 3 ? {missed:true} : false);
    }, null, {timeout:150000, polling:'raf'});
    const volley = await event.jsonValue();
    if (!volley.missed) await photograph(page, 'matchlock-volley', [volley.x,volley.z,43,-.9,.39]);
  }
  await closeAct(page, 3);
  const rallied = await record(page, '05-east-slope');
  assert.equal(rallied.objectives[1].status, 'done');
  assert.ok(rallied.wave >= 3 && rallied.jin > initial.jin, 'east-slope opposition arrived');
  await checkReport(page, 'third-act');
  const withdrawing = await selectForce(page);
  await page.locator('[data-cmd="WITHDRAW"]').click();
  await page.waitForFunction(ids => window.__SARHU_DEMO__.getState().squads
    .filter(q => ids.includes(q.id)).every(q => q.command === 'WITHDRAW' || q.orderState === 'ROUTED' || q.evacuated), withdrawing.map(q => q.id));
  await sampleFrames(page, 'withdrawal-under-pressure');
  await page.locator('.outcome-title').waitFor({timeout:300000});
  const finish = await record(page, '06-withdrawal');
  assert.ok(crossing.east >= 60, `crossing: ${JSON.stringify(crossing)}`);
  assert.ok(finish.jin - finish.jinAlive >= 300);
  assert.equal(finish.outcome, 'EVACUATED_PARTIAL');
  assert.equal(finish.objectives[2].status, 'done');
  assert.ok(finish.evacuated - rallied.evacuated >= Math.ceil(finish.strength * 0.3) && finish.evacuatedSquads > 0);
  await checkContext(page);
}
async function alternateEntries(page) {
  await page.goto(base + '?cutscene=0&tier=smooth');
  await page.locator(action('start-campaign')).click();
  await page.waitForFunction(() => window.__SARHU_DEMO__.getState().timeSec > 0.5);
  assert.equal(await page.locator('.cutscene-overlay').count(), 0);
  await checkContext(page);
  const shots = page.viewportSize().width === 1440 ? [1, 2, 3, 4, 5] : [1];
  for (const shot of shots) {
    await page.goto(base + `?shot=${shot}&tier=smooth`);
    await page.waitForFunction(() => window.__SARHU_DEMO__?.getState().paused);
    assert.equal(await page.locator('.cutscene-overlay').count(), 0);
    await checkContext(page);
  }
  await page.goto(base + '?bench=1&benchSec=1&tier=smooth');
  await page.locator('#bench-overlay').filter({hasText:'[DONE]'}).waitFor();
  assert.equal(await page.locator('.cutscene-overlay').count(), 0);
  await checkContext(page);
}
async function training(page) {
  await page.goto(base + '?scenario=training');
  await page.waitForFunction(() => window.__SARHU_DEMO__?.getState().mingInitial === 1000);
  assert.equal(await page.locator(action('tactical-map')).isVisible(), false);
  assert.equal(await page.evaluate(() => window.__SARHU_DEMO__.getState().jinInitial), 0);
  await page.locator(action('select-all')).click();
  for (const posture of ['march','attack','defend']) {
    await page.locator(`[data-posture="${posture}"]`).click();
    await page.waitForFunction(expected => {
      const selected = window.__SARHU_DEMO__.getState().squads.filter(q => q.selected);
      return selected.length === 10 && selected.every(q => q.trainingPosture === expected && q.initialCount === 100);
    }, posture);
  }
  await page.locator(action('start-opposition')).click();
  await page.waitForFunction(() => window.__SARHU_DEMO__.getState().jinInitial === 1000);
  assert.equal(await page.evaluate(() => window.__SARHU_DEMO__.getState().capturePoints?.length || 0), 0);
  await capture(page, 'training-opposition');
  await checkContext(page);
}
(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH, args:['--mute-audio', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])]});
  const failures = [];
  console.log(`Chromium ${browser.version()} · ${base}`);
  evidence.chrome = browser.version();
  try {
    for (const check of [campaign, training, alternateEntries].filter(c => !process.env.SARHU_CHECKS || process.env.SARHU_CHECKS.split(',').includes(c.name))) {
      for (const [width, height] of [[1440,900],[1280,720]]) {
        if (process.env.SARHU_WIDTH && Number(process.env.SARHU_WIDTH) !== width) continue;
        const page = await browser.newPage({viewport:{width,height}});
        page.setDefaultNavigationTimeout(120000);
        page.setDefaultTimeout(60000);
        const errors = [];
        const label = `${width}×${height} ${check.name}`;
        page.on('pageerror', e => errors.push(e.message));
        page.on('console', m => { if (m.type() === 'error' || /webgl.*(?:error|invalid)|shader.*error/i.test(m.text())) errors.push(m.text()); });
        try {
          await check(page);
          assert.deepEqual(errors, []);
          evidence.checks.push({label,passed:true});
          console.log(`PASS ${label}`);
        } catch (e) {
          evidence.checks.push({label,passed:false,message:e.message,errors});
          failures.push(label);
          console.error(`FAIL ${label}`, e.message, errors, JSON.stringify(await readBattle(page).catch(() => null)));
          if (process.env.SARHU_SCREENSHOTS) {
            fs.mkdirSync(process.env.SARHU_SCREENSHOTS, {recursive:true});
            await page.screenshot({path:path.join(process.env.SARHU_SCREENSHOTS, `failed-${check.name}-${width}.png`)}).catch(() => {});
          }
        } finally { saveResults(); await page.close(); }
      }
    }
    assert.deepEqual(failures, []);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
