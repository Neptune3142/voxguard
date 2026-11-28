/**
 * `npm run qa` — drives every page of the RUNNING app (http://localhost:4000) in headless Chrome at desktop and mobile widths and fails on:
 * console/page errors, failed API requests, horizontal overflow, and serious/critical WCAG 2 A/AA accessibility violations (axe-core).
 * Needs: the app running, and Chrome (override with CHROME=/path). Uses the real data in the database (needs ≥1 completed audio analysis, assessment, investigation).
 */
import puppeteer from 'puppeteer-core'; import fs from 'node:fs'; import { createRequire } from 'node:module';
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'; const BASE = process.env.ION_URL ?? 'http://localhost:4000';
const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const wait = ms => new Promise(r => setTimeout(r, ms));
const probe = await b.newPage(); await probe.goto(BASE + '/audio', { waitUntil: 'networkidle0' });
const J = (u) => probe.evaluate(u => fetch(u).then(r => r.json()), u);
const audio = (await J('/api/audio')).items.find(i => i.status === 'completed'), cy = (await J('/api/assessments')).items[0], inv = (await J('/api/investigations')).items[0];
const PAGES = [['Overview', '/'], ['Audio list', '/audio'], ['Audio result', '/audio/' + audio.id], ['Cyber list', '/cyber'], ['Cyber new', '/cyber/new'], ['Cyber result', '/cyber/' + cy.id], ['Investigations', '/investigations'], ['Investigation', '/investigations/' + inv.id], ['Reports', '/reports'], ['Assets', '/assets'], ['Training', '/training'], ['Activity', '/activity'], ['Settings', '/settings']];
let totalIssues = 0; const detail = [];
for (const [vp, w, h] of [['desktop', 1440, 900], ['mobile', 390, 844]]) {
  console.log(`\n=== ${vp} ${w}px ===`); console.log('page'.padEnd(18), 'console/page errs', 'failed reqs', 'h-overflow', 'axe serious+');
  for (const [name, url] of PAGES) {
    const p = await b.newPage(); await p.setViewport({ width: w, height: h }); const errs = [], failed = [];
    p.on('pageerror', e => errs.push('pageerror: ' + e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
    p.on('response', r => { if (r.status() >= 400 && r.url().includes('/api/')) failed.push(r.status() + ' ' + r.url().replace(BASE, '')); });
    await p.goto(BASE + url, { waitUntil: 'networkidle0' }); await wait(1500);
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    await p.evaluate(AXE); const axe = await p.evaluate(() => axe.run({ runOnly: ['wcag2a', 'wcag2aa'] }).then(r => r.violations.filter(v => ['serious', 'critical'].includes(v.impact)).map(v => ({ id: v.id, impact: v.impact, n: v.nodes.length, help: v.help, sample: v.nodes[0].html.slice(0, 110) }))));
    const issues = errs.length + failed.length + (overflow > 0 ? 1 : 0) + axe.length; totalIssues += issues;
    console.log(name.padEnd(18), String(errs.length).padEnd(17), String(failed.length).padEnd(11), (overflow > 0 ? '+' + overflow + 'px' : 'none').padEnd(10), axe.length);
    for (const e of errs) detail.push(`[${vp}] ${name} ERR: ${e.slice(0, 160)}`); for (const f of failed) detail.push(`[${vp}] ${name} HTTP: ${f}`); for (const a of axe) detail.push(`[${vp}] ${name} A11Y ${a.id} (${a.impact}) x${a.n}: ${a.help} — ${a.sample}`);
    await p.close();
  }
}
console.log('\nTOTAL ISSUES:', totalIssues); detail.forEach(d => console.log(' -', d)); await b.close(); process.exit(totalIssues ? 1 : 0);
