// Run against Vite or a local production build. Uses an existing Playwright installation.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const base = process.env.SARHU_URL || 'http://127.0.0.1:5173/';
const action = name => `[data-action="${name}"]`;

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
async function checkContext(page) {
  assert.equal(await page.evaluate(() => {
    const canvas = document.getElementById('scene-canvas');
    const gl = canvas?.getContext('webgl2');
    return gl && !gl.isContextLost() && gl.getError() === gl.NO_ERROR;
  }), true);
}
async function campaign(page, width, height) {
  await page.goto(base + '?tier=smooth');
  await page.locator(action('start-campaign')).click();
  const title = page.locator('.cutscene-act-title');
  await title.filter({hasText:'强渡浑河'}).waitFor();
  await page.keyboard.press('Space');
  await page.keyboard.press('Escape');
  await page.locator('.cutscene-overlay').waitFor({state:'detached'});
  const initial = await page.evaluate(() => window.__SARHU_DEMO__.getState());
  assert.equal(initial.mingInitial, 200);
  assert.equal(initial.jinInitial, 20);
  assert.ok(initial.capturePoints.every(point => point.progress === 0));
  await page.evaluate(() => window.__SARHU_DEMO__.setSimSpeed(4));
  const marchToPoint = async id => {
    await page.keyboard.press('Control+a');
    await page.locator(`button[data-point="${id}"]`).click();
    await page.waitForTimeout(1800); // let the player-facing camera pan settle
    await page.mouse.click(width / 2, height / 2, {button:'right'});
  };
  await marchToPoint('cp_suzi_ford');
  await title.filter({hasText:'先锋抢关'}).waitFor({timeout:90000});
  const ford = await page.evaluate(() => window.__SARHU_DEMO__.getState().capturePoints.find(p => p.id === 'cp_suzi_ford'));
  assert.equal(ford.progress, 1);
  assert.equal(ford.owner, 'ming');
  await page.keyboard.press('Escape');
  await page.locator(action('tactical-map')).click();
  await page.waitForFunction(() => document.querySelector('.tactical-map-body img')?.naturalWidth > 0);
  await page.keyboard.press('Escape');
  await page.locator('.tactical-map-overlay').waitFor({state:'detached'});
  await checkHud(page);
  if (process.env.SARHU_SCREENSHOTS) {
    fs.mkdirSync(process.env.SARHU_SCREENSHOTS, {recursive:true});
    await page.screenshot({path:path.join(process.env.SARHU_SCREENSHOTS, `ford-${width}x${height}.png`)});
  }
  await marchToPoint('cp_east_pass');
  await title.filter({hasText:'烽火惊变'}).waitFor({timeout:240000});
  await page.keyboard.press('Escape');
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
  await page.goto(base + '?scenario=training');
  await page.waitForFunction(() => window.__SARHU_DEMO__?.getState().mingInitial === 1000);
  assert.equal(await page.locator(action('tactical-map')).isVisible(), false);
  assert.equal(await page.evaluate(() => window.__SARHU_DEMO__.getState().jinInitial), 0);
  await page.locator(action('select-all')).click();
  for (const posture of ['march','attack','defend']) await page.locator(`[data-posture="${posture}"]`).click();
  await page.locator(action('start-opposition')).click();
  await page.waitForFunction(() => window.__SARHU_DEMO__.getState().jinInitial === 1000);
  assert.equal(await page.evaluate(() => window.__SARHU_DEMO__.getState().capturePoints?.length || 0), 0);
  await checkContext(page);
}
(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH, args:process.platform === 'darwin' ? ['--use-angle=metal'] : []});
  try {
    for (const [width, height] of [[1440,900],[1280,720]]) {
      const page = await browser.newPage({viewport:{width,height}});
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => { if (m.type() === 'error' || /webgl.*(?:error|invalid)|shader.*error/i.test(m.text())) errors.push(m.text()); });
      try {
        await campaign(page, width, height);
        await alternateEntries(page);
        assert.deepEqual(errors, []);
        console.log(`${width}×${height} · 三幕、舆图、HUD、WebGL2、跳过过场、定镜与演武通过`);
      } catch (e) { console.error(errors); throw e; } finally { await page.close(); }
    }
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
