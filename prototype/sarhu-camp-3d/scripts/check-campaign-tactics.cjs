// Run against the local demo using an existing Playwright and Chrome installation.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({channel: 'chrome', executablePath: process.env.CHROME_PATH, headless: true});
  try {
    const page = await browser.newPage({viewport: {width: 1440, height: 900}});
    page.setDefaultTimeout(90000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const read = () => page.evaluate(() => {
      const api = window.__SARHU_DEMO__;
      const squads = api.getState().squads.filter(s => s.isVanguardPlayer && s.selected);
      return {speed: api.getSimSpeed(), ids: squads.map(s => s.id), orders: squads.map(s => [s.id, s.command, s.targetX, s.targetZ])};
    });
    await page.goto((process.env.SARHU_URL || 'http://127.0.0.1:5173/') + '?cutscene=0&tier=smooth', {waitUntil:'domcontentloaded', timeout:120000});
    await page.locator('[data-action="start-campaign"]').click({timeout:90000});
    await page.waitForFunction(() => window.__SARHU_DEMO__?.getState().timeSec > .1);
    await page.keyboard.press('Control+a');
    const original = await read();
    assert.equal(original.ids.length, 4);
    for (let i = 1; i <= 5; i++) {
      await page.keyboard.press(`Control+${i}`);
      await page.keyboard.press('Escape');
      await page.keyboard.press(String(i));
      assert.deepEqual((await read()).ids, original.ids);
    }
    const drag = async () => {
      await page.mouse.move(680, 440);
      await page.mouse.down({button: 'right'});
      await page.mouse.move(850, 480, {steps: 4});
    };
    // Observe the actual WebGL draw during the gesture, in addition to checking the order queue.
    const pointsDrawn = page.evaluate(() => new Promise((resolve, reject) => {
      const gl = document.querySelector('#scene-canvas').getContext('webgl2');
      const draw = gl.drawArrays;
      const timer = setTimeout(() => { gl.drawArrays = draw; reject(Error('Missing 400-point preview')); }, 12000);
      gl.drawArrays = function(mode, from, count) {
        const result = draw.call(this, mode, from, count);
        if (mode === gl.POINTS && count === 400 && window.__SARHU_DEMO__.getSimSpeed() === .3) {
          clearTimeout(timer); gl.drawArrays = draw; resolve(count);
        }
        return result;
      };
    }));
    await drag();
    assert.equal(await pointsDrawn, 400);
    assert.equal((await read()).speed, .3);
    assert.deepEqual((await read()).orders, original.orders);
    const out = process.env.SARHU_SCREENSHOTS;
    if (out) await page.screenshot({path:require('node:path').join(out,'formation-preview.jpg')});
    await page.keyboard.press('Escape');
    await page.mouse.up({button:'right'});
    assert.deepEqual(await read(), original);
    await drag();
    await page.mouse.up({button:'right'});
    await page.waitForFunction(() => window.__SARHU_DEMO__.getState().squads.some(s => s.selected && s.command === 'MOVE'));
    assert.equal((await read()).speed, original.speed);
    await page.keyboard.press('BracketLeft');
    await page.keyboard.press('BracketLeft');
    assert.equal((await read()).speed, .3);
    await page.keyboard.press('BracketRight');
    assert.equal((await read()).speed, 1);
    await page.locator('#scene-canvas').click({position:{x:650,y:380}});
    await page.keyboard.press('Tab');
    assert.equal((await read()).speed, .3);
    await page.keyboard.press('Tab');
    for (let i=0;i<12;i++) await page.mouse.wheel(0,-130);
    await page.waitForTimeout(1000);
    if (out) await page.screenshot({path:require('node:path').join(out,'low-camera.jpg')});
    await page.evaluate(() => window.__SARHU_DEMO__.switchScenario('training', false));
    await page.keyboard.press('1');
    assert.equal((await read()).ids.length, 1);
    await page.keyboard.press('BracketLeft');
    await page.keyboard.press('BracketLeft');
    await drag();
    assert.equal((await read()).speed, 1);
    await page.mouse.up({button:'right'});
    assert.deepEqual(errors, []);
    console.log('Campaign deployment preview, cancel/release, slow speed, groups 1–5, and training isolation passed.');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
