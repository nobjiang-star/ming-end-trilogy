import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
import fs from 'fs';
import path from 'path';

const OUT = '/workspace/p1-fort-glb-wire';
const URL = process.env.SARHU_URL || 'http://127.0.0.1:5173/?scenario=sarhu';
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.setDefaultTimeout(180000);

await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => !!window.__SARHU_DEMO__ && !!document.getElementById('scene-canvas'), { timeout: 90000 });
await page.waitForTimeout(1500);

// Enter first campaign if scenario chooser is up
const enterSelectors = [
  'button:has-text("进入第一关战役")',
  'text=进入第一关战役',
  '[data-action="enter-sarhu"]',
  '[data-action="start-sarhu"]',
  'button:has-text("进入第一关")',
];
for (const sel of enterSelectors) {
  const loc = page.locator(sel).first();
  if (await loc.count()) {
    try {
      await loc.click({ timeout: 3000 });
      console.log('clicked', sel);
      break;
    } catch (e) {
      console.log('click fail', sel, String(e).slice(0, 120));
    }
  }
}

// Dismiss cutscenes
for (let i = 0; i < 12; i++) {
  const overlay = await page.locator('.cutscene-overlay').count();
  const chooser = await page.locator('text=进入第一关战役').count();
  if (!overlay && !chooser) break;
  if (chooser) {
    await page.locator('text=进入第一关战役').first().click({ timeout: 2000 }).catch(() => {});
  }
  await page.keyboard.press('Escape');
  await page.waitForTimeout(350);
  await page.keyboard.press('Space');
  await page.waitForTimeout(350);
}

await page.waitForTimeout(3500);

// Soften HUD
await page.evaluate(() => {
  document.querySelectorAll('[class*="hud-"], .cutscene-overlay').forEach((el) => {
    el.style.opacity = '0.12';
    el.style.pointerEvents = 'none';
  });
});

async function shot(name, x, z, dist, yaw, pitch) {
  await page.evaluate(({ x, z, dist, yaw, pitch }) => {
    window.__SARHU_DEMO__.setCamera(x, z, dist, yaw, pitch);
  }, { x, z, dist, yaw, pitch });
  await page.waitForTimeout(2000);
  const meta = await page.evaluate(() => ({
    fps: window.__SARHU_DEMO__.getFps?.() ?? null,
    act: window.__SARHU_DEMO__.getState?.()?.campaignAct ?? null,
    hasChooser: !!document.body.innerText.includes('进入第一关战役'),
  }));
  const file = path.join(OUT, name);
  await page.screenshot({ path: file, type: 'png' });
  console.log('wrote', file, meta);
  return file;
}

const files = [];
files.push(await shot('env_p0_valley_overview.png', -210, 10, 220, -0.35, 0.58));
files.push(await shot('env_p0_ford_wet_edge.png', -160.7, 26, 88, 0.95, 0.42));
files.push(await shot('env_p0_mid_slope_woods.png', -230, 80, 120, -0.95, 0.50));
files.push(await shot('env_p0_ad_gate_midnear_a.png', -185, 40, 125, 0.25, 0.48));
files.push(await shot('env_p0_ad_gate_midnear_b.png', -250, 120, 145, -1.15, 0.50));

for (const f of files.map((x) => path.basename(x))) {
  fs.copyFileSync(path.join(OUT, f), path.join('/workspace/1619-p1-fort-glb/logs', f));
}

await browser.close();
console.log('DONE');
