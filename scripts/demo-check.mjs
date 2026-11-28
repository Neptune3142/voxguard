// Drives the demo card in a real browser: Real.m4a, then AI.mp3 — verdict + score appear only after each clip ends. Needs the app running + Chrome.
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'; const URL = process.env.ION_WEB ?? 'http://localhost:5173';
const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
const p = await b.newPage(); await p.setViewport({ width: 1280, height: 1000 }); const errors = [];
p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); }); p.on('pageerror', (e) => errors.push(String(e)));
await p.goto(URL + '/audio', { waitUntil: 'networkidle2' }); await p.waitForSelector('[data-testid=demo-play]'); await p.evaluate(() => localStorage.clear());
const t0 = Date.now(); await p.click('[data-testid=demo-play]'); const log = []; let last = '';
while (Date.now() - t0 < 120000) {
  const s = await p.evaluate(() => ({ status: document.querySelector('[role=status]')?.textContent, real: document.querySelector('[data-testid=demo-label-real]')?.textContent, ai: document.querySelector('[data-testid=demo-label-ai]')?.textContent, done: !!document.querySelector('[data-testid=demo-footnote]') }));
  const key = JSON.stringify([s.status, s.real, s.ai]); if (key !== last) { last = key; log.push(`${((Date.now() - t0) / 1000).toFixed(1)}s  ${s.status}${s.real ? '  [real card shows: ' + s.real + ']' : ''}${s.ai ? '  [ai card shows: ' + s.ai + ']' : ''}`); }
  if (s.done) break; await new Promise((r) => setTimeout(r, 300));
}
const out = await p.evaluate(() => Object.fromEntries(['real', 'ai'].map((k) => [k, document.querySelector(`[data-testid=demo-result-${k}]`)?.innerText.replace(/\n+/g, ' | ') ?? document.querySelector(`[data-testid=demo-error-${k}]`)?.innerText ?? 'no result'])));
console.log(log.join('\n')); console.log('\nReal.m4a →', out.real); console.log('AI.mp3   →', out.ai); console.log('console errors:', errors.length ? errors : 'none');
await p.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' });
const ax = await p.evaluate(async () => (await window.axe.run(document.querySelector('[data-testid=demo-player]'), { runOnly: ['wcag2a', 'wcag2aa'] })).violations.map((v) => `${v.id}: ${v.help}`)); console.log('accessibility:', ax.length ? ax : 'no violations');
await p.screenshot({ path: process.env.SHOT ?? 'docs/screenshots/34-live-demo.png', clip: { x: 0, y: 0, width: 1280, height: 520 } }); await b.close();
