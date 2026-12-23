// Exercise the exact portable document on disk and a fresh loopback journal.
// Reuse the product's layout probe and device profile. No outside requests.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, firefox, webkit } from '@playwright/test';
import { hashFile, validateProfile } from '../../../experience.mjs';
import { layout } from '../../../experience-browser.mjs';
import { catalogue } from './exercise.mjs';
import { render } from './build.mjs';
import { serve } from './server.mjs';

const profile = validateProfile();
const engine = process.env.PULSE_BROWSER || 'chromium';
const type = { chromium, firefox, webkit }[engine];
assert.ok([chromium, firefox, webkit].includes(type), 'Choose chromium, firefox or webkit');
const expected = render(await catalogue()).html;
const candidate = createHash('sha256').update(expected).digest('hex');
const nonce = randomUUID();
const [file, evidence] = process.argv.slice(2);
const out = evidence ? join(resolve(evidence), engine, nonce) : mkdtempSync(join(tmpdir(), 'pulse-checks-'));
if (evidence) mkdirSync(out, { recursive: true });
const source = file ? resolve(file) : join(out, 'Checkpoints.html');
if (!file) writeFileSync(source, expected);
assert.equal(hashFile(source), candidate, 'Document differs from this build');

const checks = Object.fromEntries(profile.readiness.map((key) => [key, []]));
const result = { candidate, nonce, engine, checks, views: [], axe: [], errors: [], injected: [] };
let droppedReply;
let mode;
function check(category, value, proof) {
  const ok = Boolean(value);
  checks[category].push({ mode, ok, proof });
  if (!ok) console.error(mode, category, proof);
}
const browser = await type.launch({
  executablePath: process.env['PLAYWRIGHT_' + engine.toUpperCase() + '_EXECUTABLE_PATH'],
});
result.version = browser.version();
let service;
const folders = [];
const chosen = '[role="radio"][aria-checked="true"]';
const ready = (page) => page.locator(chosen).waitFor();
const active = (page, selector) =>
  page.evaluate((selector) => document.activeElement.matches(selector), selector);
const shown = (page, selector) => page.locator(selector).innerText();
const clear = async (page, message) => {
  await page.getByRole('heading', { name: message }).waitFor();
  const snapshot = await page.locator('body').ariaSnapshot();
  const text = await page
    .locator('body')
    .evaluate(
      (el) =>
        el.innerText +
        el.querySelector('#status').textContent +
        (el.querySelector('#outcome')?.textContent || '')
    );
  check(
    'suppression',
    !(await page.locator('.plot,#closeup,table,.correction,.edition,.inline-counts').count()) &&
      !/\d+%|\d+ of \d+|percentage points|SYN-|FX0|[\d,]+ searches/.test(text + snapshot),
    message
  );
};
async function observe(page, href) {
  page.setDefaultTimeout(6500);
  page.on('pageerror', (e) => result.errors.push([mode, e.message]));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const url = m.location().url;
    if (droppedReply && url === droppedReply && m.text() === 'Failed to load resource: net::ERR_FAILED') {
      result.injected.push([mode, 'Injected withdrawal failure', m.text()]);
      return;
    }
    result.errors.push([mode, url.slice(0, 100), m.text().slice(0, 180)]);
  });
  const origin = new URL(href).origin;
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url === href || (mode === 'local' && new URL(url).origin === origin)) return route.continue();
    result.errors.push([mode, 'Network request outside example']);
    return route.abort();
  });
}

async function open(href) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: 'en-GB',
    reducedMotion: 'reduce',
    hasTouch: true,
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  await observe(page, href);
  await page.addInitScript({ path: createRequire(import.meta.url).resolve('axe-core/axe.min.js') });
  await page.goto(href);
  await ready(page);
  return page;
}

// axe leaves chart values and some dialog text for review. Compare actual
// label meanings and computed colours. A modal must also be reachable on top.
function examine(incomplete) {
  const findings = [];
  const light = (rgb) =>
    rgb
      .match(/[\d.]+/g)
      .slice(0, 3)
      .map(Number)
      .reduce((n, c, i) => {
        const v = c / 255;
        return n + (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i];
      }, 0);
  const scroller = document.querySelector('dialog[open] .dialog-scroll');
  const scroll = scroller?.scrollTop;
  for (const [id, nodes] of incomplete) {
    for (const [selectors] of nodes) {
      const selector = selectors.join(' ');
      const el = document.querySelector(selector);
      if (id === 'label-content-name-mismatch' && el.matches('[role="radio"]')) {
        const label = el.getAttribute('aria-label');
        const values = [...el.querySelectorAll('.dot span')].map((d) => parseInt(d.textContent));
        const diff = values[0] - values[1];
        const day = el.querySelector('.cp-day').innerText;
        const gap = el.querySelector('.cp-gap').innerText;
        const sign = diff < 0 ? '−' : '+';
        const ok =
          label.includes('day ' + day + ',') &&
          values.every((v) => label.includes(v + '%')) &&
          (diff === 0
            ? gap === 'Level' && label.includes('Level with peers')
            : gap === sign + Math.abs(diff) + ' pp' &&
              label.includes(Math.abs(diff) + ' percentage points ' + (diff < 0 ? 'below' : 'above')));
        findings.push({ id, selector, label, values, day, gap, ok });
      } else if (id === 'color-contrast') {
        let bg,
          top = el;
        while (top) {
          bg = getComputedStyle(top).backgroundColor;
          if (bg.startsWith('rgb(')) break;
          top = top.parentElement;
        }
        const fg = getComputedStyle(el).color;
        const [a, b] = [light(fg), light(bg)].sort((a, b) => a - b);
        const ratio = (b + 0.05) / (a + 0.05);
        let exposed = true;
        if (el.closest('dialog')) {
          el.scrollIntoView({ block: 'center', behavior: 'instant' });
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          exposed = hit === el || el.contains(hit);
        }
        findings.push({ id, selector, fg, bg, ratio, exposed, ok: ratio >= 4.5 && exposed });
      } else findings.push({ id, selector, ok: false });
    }
  }
  if (scroller) scroller.scrollTop = scroll;
  return findings;
}

async function inspect(page, name, scan = false) {
  const r = await page.evaluate(layout);
  const { content, ...geometry } = r;
  const file = mode + '-' + name + '.png';
  await page.screenshot({ path: join(out, file), fullPage: !r.box, animations: 'disabled' });
  result.views.push({ mode, name, file, digest: hashFile(join(out, file)), ...geometry });
  const problem = (...lists) => name + ' ' + lists.flat().join(' ');
  check(
    'viewport',
    r.width === r.scroll && !r.clips.length && !r.collisions.length && !r.nested.length,
    problem([r.width, r.scroll], r.clips, r.collisions, r.nested)
  );
  check('typography', !r.broken.length, problem(r.broken));
  check('targets', !r.hits.length, problem(r.hits));
  check('brand', r.images.length === 1 && r.images.every(Boolean), name);
  check('semantics', r.main === 1 && r.semantic === 1, name);
  check('motion', r.motion, name);
  check('copy', r.title && !/undefined|NaN|TODO|[Ll]orem|TBD/.test(content), name + ' ' + r.title);
  if (r.box)
    check('shallow', r.box.top >= -1 && r.box.bottom <= r.box.height + 1, name + ' ' + JSON.stringify(r.box));
  if (scan) {
    const report = await page.evaluate(async () => {
      const a = await window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      });
      const describe = (item) => [item.id, item.nodes.map((n) => [n.target, n.failureSummary])];
      return {
        version: a.testEngine.version,
        violations: a.violations.map(describe),
        incomplete: a.incomplete.map(describe),
      };
    });
    const followUp = await page.evaluate(examine, report.incomplete);
    result.axe.push({ mode, name, ...report, followUp });
    const failed = followUp.filter((x) => !x.ok);
    check(
      'semantics',
      !failed.length,
      name + ' checks ' + followUp.length + ' ' + JSON.stringify(failed).slice(0, 350)
    );
    check('contrast', !report.violations.some((v) => v[0].includes('contrast')), name);
    check('semantics', !report.violations.length, name + ' ' + JSON.stringify(report.violations).slice(0, 500));
  }
  return r;
}

// A compact phone should show the counts beneath day 30. On very shallow
// screens a keyboard retry must reveal the whole heading and its outline.
async function shortScreens(page) {
  for (const [width, height, scale = 100] of [
    [360, 640],
    [375, 667],
    [390, 700],
    [414, 736],
    [320, 220],
    [568, 220],
    [667, 220],
    [320, 220, 200],
    [360, 640, 125],
  ]) {
    await page.setViewportSize({ width, height });
    await page.evaluate((scale) => {
      document.documentElement.style.fontSize = scale === 100 ? '' : scale + '%';
      window.scrollTo(0, 0);
    }, scale);
    const label = width + 'x' + height + (scale === 100 ? '' : '-text-' + scale);
    if (height === 220 || scale > 100) {
      if (scale > 100) await page.locator('[data-checkpoint="1"]').click();
      await page.locator('#demo').click();
      await page.locator('dialog [data-case="stale"]').click();
      await clear(page, 'The feed is out of date.');
      await page.locator('.hold [data-case="retry"]').focus();
      await page.keyboard.press('Enter');
      await ready(page);
      await page.locator('.returning').waitFor({ state: 'detached' });
      check('keyboard', await active(page, 'main h1'), label + ' focus after retry');
    }
    const state = await page.evaluate(() => {
      const frame = (selector) => {
        const { top, bottom } = document.querySelector(selector).getBoundingClientRect();
        return [Math.floor(top), Math.ceil(bottom)];
      };
      return {
        scope: frame('.pick'),
        heading: frame('main h1'),
        chart: frame('.checks'),
        counts: frame('#inline-counts'),
      };
    });
    const [top, bottom] = state.heading;
    check(
      'shallow',
      (scale > 100 || state.scope[0] >= 0) && top >= 6 && bottom + 6 <= height,
      label + ' ' + JSON.stringify(state)
    );
    if (height !== 220 && scale === 100)
      check(
        'viewport',
        state.chart[0] > bottom &&
          state.chart[1] <= state.counts[0] &&
          state.counts[0] < state.counts[1] &&
          state.counts[1] <= height,
        label + ' ' + JSON.stringify(state)
      );
    await inspect(page, 'short-' + label, width === 375);
    if (scale > 100) {
      await page.keyboard.press('Tab');
      const row = await page.locator(chosen).boundingBox();
      check(
        'keyboard',
        (await active(page, '[data-checkpoint="1"]')) && row.y >= 0 && row.y + row.height <= height,
        label + ' show the whole selected day ' + JSON.stringify(row)
      );
    }
  }
  await page.evaluate(() => (document.documentElement.style.fontSize = ''));
}

async function screens(page) {
  for (const width of [...profile.widths, 360, 640, 790, 897, 909, 1193, 1536]) {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
    const r = await inspect(page, String(width), [320, 390, 1280].includes(width));
    check(
      'controls',
      ['50%', '65%', '40 of 80', '260 of 400', 'Level on day 7. Behind on day 14.'].every((s) =>
        r.content.includes(s)
      ),
      String(width)
    );
  }
  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 640 });
    await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
    const r = await inspect(page, width + '-large');
    check('zoom', r.size >= 32 && r.scroll === width && !r.broken.length, String(width));
    await page.locator('.proof').click();
    await inspect(page, width + '-large-method', width === 320);
    await page.keyboard.press('Escape');
    await page.evaluate(() => document.documentElement.style.removeProperty('font-size'));
  }
  for (const width of [320, 375, 390, 768]) {
    await page.setViewportSize({ width, height: 680 });
    await page.locator('.proof').click();
    const viewport = await page.evaluate(async () => {
      const v = window.visualViewport;
      const layer = document.querySelector('.dialog-scroll');
      const before = scrollY;
      Object.defineProperty(v, 'height', { value: 284, configurable: true });
      Object.defineProperty(v, 'offsetTop', { value: 8, configurable: true });
      v.dispatchEvent(new Event('resize'));
      layer.scrollTop = layer.scrollHeight;
      await new Promise(requestAnimationFrame);
      const r = document.querySelector('dialog').getBoundingClientRect();
      const c = document.querySelector('.close').getBoundingClientRect();
      const hit = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2);
      return {
        top: r.top,
        bottom: r.bottom,
        close: !!hit?.closest('.close'),
        fixed: scrollY === before,
        scrollable: layer.scrollTop > 0,
        locked: getComputedStyle(document.documentElement).overflowY === 'hidden',
      };
    });
    check(
      'shallow',
      viewport.top >= 7 &&
        viewport.bottom <= 293 &&
        viewport.close &&
        viewport.fixed &&
        viewport.scrollable &&
        viewport.locked,
      'Reduced viewport ' + width + ' ' + JSON.stringify(viewport)
    );
    await inspect(page, width + '-reduced-height');
    await page.locator('.close').tap();
    await page.evaluate(() => {
      delete window.visualViewport.height;
      delete window.visualViewport.offsetTop;
      window.visualViewport.dispatchEvent(new Event('resize'));
    });
  }
  await page.setViewportSize({ width: 844, height: 320 });
  await page.locator('#demo').tap();
  await inspect(page, 'shallow', true);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  const scroll = (y) =>
    page.evaluate(async (y) => {
      window.scrollTo(0, y);
      await new Promise((r) => requestAnimationFrame(r));
      return { offset: scrollY, top: document.querySelector('h1').getBoundingClientRect().top };
    }, y);
  const start = await scroll(0);
  const end = await scroll(1800);
  const back = await scroll(0);
  check('forward', end.offset > 0 && end.top < start.top, JSON.stringify(end));
  check('reverse', back.offset === 0 && back.top === start.top, JSON.stringify(back));
}

async function announced(page, selector, expected) {
  const message = await page.locator('#outcome').textContent();
  check(
    'semantics',
    (await active(page, selector + '[aria-describedby="outcome"]')) &&
      (await page.locator('#status').textContent()) === '' &&
      message.startsWith('Simulated') &&
      expected.test(message),
    selector + ' ' + expected + ' ' + message
  );
}

// Also check the non-interactive print presentation. The same sheet must
// identify simulated figures if the user prints from an open dialog.
async function onPaper(page, corrected) {
  const size = page.viewportSize();
  try {
    await page.emulateMedia({ media: 'print' });
    for (const [width, height] of [
      [690, 940],
      [940, 690],
    ]) {
      await page.setViewportSize({ width, height });
      const sheet = await page.evaluate(() => ({
        mark: getComputedStyle(document.querySelector('.brand'), '::after').content,
        words: document.body.innerText,
        scroll: document.documentElement.scrollWidth,
      }));
      check(
        'identity',
        sheet.mark.includes('Simulated data only') && sheet.words.includes('UK fractional CFO'),
        'Simulated desk on paper ' + width
      );
      check(
        'viewport',
        sheet.scroll === width && !(await page.locator('dialog').isVisible()),
        'Flat print view ' + width
      );
      check(
        'copy',
        !sheet.words.includes('Choose a day') &&
          (corrected
            ? [
                '44 of 80',
                '260 of 400',
                'Four dates corrected',
                'Each search counts equally',
                '10 percentage points below peers',
              ].every((t) => sheet.words.includes(t))
            : sheet.words.includes('Permission withdrawn') && !/\d+ of \d+|\d+%|corrected/.test(sheet.words)),
        'Selected counts or hold on paper ' + width
      );
    }
  } finally {
    await page.emulateMedia({ media: 'screen' });
    await page.setViewportSize(size);
  }
}

// The retry result can settle while the user has moved on. Put focus on
// another control as soon as the chart is visible, before any deferred
// restoration. A pending announcement must respect the new location.
async function moveAfterRetry(page) {
  await page.locator('#demo').click();
  await page.locator('dialog [data-case="stale"]').click();
  await clear(page, 'The feed is out of date.');
  await page.locator('.hold [data-case="retry"]').focus();
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      if (!document.querySelector('.plot')) return;
      observer.disconnect();
      document.querySelector('#demo').focus();
    });
    observer.observe(document.querySelector('#page'), { childList: true, subtree: true });
  });
  await page.keyboard.press('Enter');
  await ready(page);
  await page.evaluate(() => new Promise((done) => setTimeout(done, 300)));
  check(
    'keyboard',
    (await active(page, '#demo')) && !(await page.locator('#outcome').count()),
    'No late focus change after moving away from retry'
  );
}

async function journey(page) {
  const chooseBook = async (key) => {
    await page.locator('.pick').tap();
    await page.locator('[data-book="' + key + '"]').tap();
  };
  const chooseCase = async (name) => {
    await page.locator('#demo').tap();
    await page.locator('[data-case="' + name + '"]').tap();
  };
  await page.locator(chosen).focus();
  await page.keyboard.press('ArrowUp');
  check(
    'keyboard',
    (await active(page, '[data-checkpoint="1"]')) && (await shown(page, '#inline-counts')).includes('20 of 80'),
    'Day 14 on ArrowUp'
  );
  check(
    'semantics',
    (await page.locator('#status').textContent()) === '' && !(await page.locator('#outcome').count()),
    'Day speaks on the radio only'
  );
  await page.keyboard.press('Home');
  check('controls', (await shown(page, '#closeup')).includes('Level with peers'), 'Day 7 parity');
  await page.keyboard.press('ArrowLeft');
  check('keyboard', await active(page, '[data-checkpoint="2"]'), 'Day selector wraps');
  await page.keyboard.press('Tab');
  check('keyboard', await active(page, '.proof'), 'One tab stop for the day group');
  await page.keyboard.press('Enter');
  await page.locator('dialog[open]').waitFor();
  check('keyboard', await active(page, '.close'), 'Initial dialog focus');
  await page.keyboard.press('Shift+Tab');
  check('keyboard', await active(page, '.dialog-scroll'), 'Reverse focus in dialog');
  await page.keyboard.press('Tab');
  check('keyboard', await active(page, '.close'), 'Forward focus in dialog');
  check(
    'semantics',
    (await page.getByRole('dialog', { name: 'Simulated data UK fractional CFO', exact: true }).isVisible()) &&
      (await page.getByRole('document', { name: 'UK fractional CFO' }).getByRole('table').isVisible()),
    'Read the labelled table inside its own document'
  );
  const table = page.getByRole('table');
  for (const [i, day] of [7, 14, 30].entries()) {
    const row = table.getByRole('row').nth(i + 1);
    check(
      'semantics',
      (await row.getByRole('rowheader', { name: day + ' days.', exact: true }).isVisible()) &&
        (await row.getByRole('cell').count()) === 3,
      'Distinct spoken day and rates at day ' + day
    );
  }
  await inspect(page, 'method', true);
  check(
    'controls',
    (await shown(page, 'table')).includes('260 of 400') &&
      (await shown(page, 'dialog')).includes('22 Dec 2025 to 21 Nov 2026'),
    'Counts and opening window'
  );
  await page.keyboard.press('Escape');
  check('keyboard', await active(page, '.proof'), 'Returns to Check the numbers');

  for (const [key, match] of [
    ['us-cfo', '10 percentage points above'],
    ['us-cto', 'Level with peers'],
  ]) {
    await chooseBook(key);
    await ready(page);
    check('controls', (await shown(page, '#closeup h2')).includes(match), key);
    await announced(
      page,
      '.pick',
      key === 'us-cfo' ? /US fractional CFO.*10 percentage points above/ : /US fractional CTO.*Level with peers/
    );
    await inspect(page, key);
  }
  for (const key of ['uk-cto', 'uk-coo', 'us-ceo']) {
    await chooseBook(key);
    await clear(page, 'Comparison withheld.');
    await announced(page, '.pick', /Comparison withheld/);
  }
  await inspect(page, 'withheld', true);
  await page.getByRole('button', { name: 'Choose another comparison' }).click();
  await inspect(page, 'chooser', true);
  await page.locator('[data-book="uk-cfo"]').click();
  await ready(page);
  check('recovery', (await shown(page, 'main')).includes('40 of 80'), 'Change to a permitted selection');
  await chooseCase('corrected');
  await ready(page);
  check('controls', (await shown(page, 'main')).includes('44 of 80'), 'Corrected numerator');
  await announced(page, 'main', /Four dates corrected.*55%.*44 of 80.*260 of 400.*10 percentage points below/);
  await inspect(page, 'corrected', true);
  await page.locator('.correction').tap();
  await inspect(page, 'correction', true);
  await onPaper(page, true);
  const copy = await shown(page, 'dialog');
  check(
    'controls',
    ['UK fractional CFO', '40 of 80', '44 of 80', '20 of 80', '24 of 80', '15 to 10'].every((s) =>
      copy.includes(s)
    ),
    'Correction history'
  );
  await page.keyboard.press('Escape');
  if (mode === 'local') {
    await page.reload();
    await ready(page);
    check('recovery', (await shown(page, 'main')).includes('44 of 80'), 'Reload retains journal correction');
  }
  for (const [sample, expected] of [
    ['missing', 'A day is missing.'],
    ['empty', 'No searches received.'],
    ['stale', 'The feed is out of date.'],
    ['offline', 'Couldn’t load the comparison.'],
  ]) {
    await chooseCase(sample);
    await clear(page, expected);
    await announced(page, 'main', new RegExp(expected.slice(0, -1)));
    await inspect(page, sample, sample === 'missing');
    const retry = page.locator('.hold [data-case="retry"]');
    const keyboard = sample === 'stale' || sample === 'missing';
    if (keyboard) {
      await retry.focus();
      await page.keyboard.press('Enter');
    } else await retry.click();
    await ready(page);
    check('recovery', (await shown(page, 'main')).includes('44 of 80'), 'Correction survives ' + sample);
    // Some browsers leave pointer buttons unfocused. A keyboard retry
    // must take focus to the new heading and leave no old controls.
    const heading = keyboard || (await active(page, 'main h1'));
    await announced(page, heading ? 'main h1' : 'main', /Four dates corrected.*44 of 80/);
    await page.locator('.returning').waitFor({ state: 'detached' });
    if (keyboard) {
      await page.keyboard.press('Tab');
      check('keyboard', await active(page, chosen), 'The first Tab after retry reaches the selected day');
    }
  }
  if (mode === 'local') {
    await page.locator('#demo').tap();
    const options = await page
      .locator('dialog [data-case]')
      .evaluateAll((els) => els.map((e) => e.dataset.case));
    check(
      'recovery',
      (await shown(page, 'dialog')).includes('reached its limit') && options.join() === 'withdrawn,fresh',
      'At the journal limit only withdrawal and a new example are available'
    );
    await page.keyboard.press('Escape');
  }
  await chooseCase('withdrawn');
  await clear(page, 'Permission withdrawn.');
  await announced(page, 'main', /Permission withdrawn/);
  await inspect(page, 'withdrawn', true);
  await onPaper(page, false);
  if (mode === 'local') {
    await page.reload();
    await clear(page, 'Permission withdrawn.');
  }
  await page.locator('.hold [data-case="fresh"]').click();
  await ready(page);
  check(
    'recovery',
    (await shown(page, 'main')).includes('40 of 80') && !(await page.locator('.correction').count()),
    'A separate new example'
  );
}

async function forcedColours(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ forcedColors: 'active' });
  if (await page.evaluate(() => matchMedia('(forced-colors:active)').matches)) {
    await page.locator(chosen).focus();
    await page.keyboard.press('ArrowUp');
    const outline = await page.locator(chosen).evaluate((el) => {
      const style = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      const space = parseFloat(style.outlineOffset);
      const reach = space + parseFloat(style.outlineWidth);
      return {
        space,
        inside: box.left >= reach && box.right + reach <= innerWidth,
        painted: style.outlineStyle !== 'none',
      };
    });
    check(
      'contrast',
      outline.space >= 3 && outline.inside && outline.painted,
      'Forced colours ' + JSON.stringify(outline)
    );
    await inspect(page, 'forced');
    await page.keyboard.press('End');
  }
  await page.emulateMedia({ forcedColors: 'none' });
}

// A short day-7 explanation used to shrink the first row and move the
// second under a pointer that had stayed still. Also keep the evidence
// button and the selected row in the table consistent with the plot.
async function repeatSelection(page) {
  const day = (index) => page.locator('[data-checkpoint="' + index + '"]');
  const bounds = () =>
    page.locator('[data-checkpoint],.proof').evaluateAll((els) =>
      els.flatMap((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return [x + scrollX, y + scrollY, width, height];
      })
    );
  for (const motion of ['no-preference', 'reduce']) {
    await page.emulateMedia({ reducedMotion: motion });
    for (const [width, height] of [
      [375, 667],
      [1024, 768],
      [1280, 720],
      [1440, 900],
      [1920, 1080],
    ]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => window.scrollTo(0, 0));
      const baseline = await bounds();
      const box = await day(0).boundingBox();
      const x = Math.round(box.x + 20);
      const y = Math.round(box.y + box.height - 10);
      const seq = [];
      for (const i of [0, 0, 1, 2]) {
        if (i === 0) await page.mouse.click(x, y);
        else await day(i).click();
        await page.evaluate(() => new Promise(requestAnimationFrame));
        seq.push(await page.locator(chosen).getAttribute('data-checkpoint'));
        const drift = (await bounds()).map((v, j) => Math.abs(v - baseline[j]));
        check(
          'controls',
          drift.length === 16 && Math.max(...drift) < 1,
          [motion, width, i, 'Movement', Math.max(...drift)].join(' ')
        );
      }
      check('controls', seq.join() === '0,0,1,2', [motion, width, x, y, seq].join(' '));
    }
  }
  for (const [index, value] of [7, 14, 30].entries()) {
    await day(index).click();
    await page.locator('.proof').click();
    check(
      'controls',
      (await page.locator('tbody tr[aria-current="true"] th').evaluate((e) => e.firstChild.nodeValue)) ===
        String(value),
      'Emphasise only day ' + value
    );
    await page.keyboard.press('Escape');
  }
}

async function returning(page) {
  for (const [width, height] of [
    [320, 568],
    [375, 667],
  ]) {
    await page.setViewportSize({ width, height });
    await page.locator('.pick').tap();
    await page.locator('[data-book="us-cfo"]').tap();
    await ready(page);
    await page.locator('[data-checkpoint="1"]').tap();
    await page.locator('#demo').tap();
    await page.locator('[data-case="stale"]').tap();
    await clear(page, 'The feed is out of date.');
    await page.locator('.hold [data-case="retry"]').tap();
    for (const step of ['retry', 'reload']) {
      if (step === 'reload') {
        await page.evaluate(() => window.scrollTo(0, 160));
        assert.ok(await page.evaluate(() => scrollY > 0));
        await page.reload();
      }
      await ready(page);
      const resets = step === 'reload' && mode === 'offline';
      const role = resets ? 'UK fractional CFO' : 'US fractional CFO';
      const fresh = await page.evaluate(async () => {
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        const label = document.querySelector('.plot-scope');
        const y = label.getBoundingClientRect();
        return { scroll: scrollY, visible: y.top >= 0 && y.bottom <= innerHeight, label: label.innerText };
      });
      check(
        'recovery',
        fresh.scroll === 0 &&
          fresh.visible &&
          fresh.label.includes('Simulated') &&
          fresh.label.includes(role) &&
          (await shown(page, '.pick')).includes(role) &&
          (await page.locator(chosen).getAttribute('data-checkpoint')) === (resets ? '2' : '1'),
        step + ' ' + width + ' ' + JSON.stringify(fresh)
      );
      if (width === 375) await inspect(page, 'return-' + step);
    }
  }
}

async function withoutScript(url) {
  const page = await browser.newPage({
    javaScriptEnabled: false,
    reducedMotion: 'reduce',
    viewport: { width: 320, height: 568 },
  });
  try {
    await observe(page, url);
    await page.goto(url);
    const box = await page.locator('main .intro').boundingBox();
    check(
      'offline',
      box.y >= 0 &&
        box.y + box.height <= 568 &&
        (await shown(page, 'main')).includes('needs JavaScript') &&
        (await page.locator('#demo').isDisabled()) &&
        !(await page.locator('[role="radio"],table,.hold').count()),
      'Actionable fallback in a script-free viewer'
    );
    await inspect(page, 'without-script');
  } finally {
    await page.context().close();
  }
}

// Deliberately hold real loopback replies. The visibility event is
// simulated. Every write goes through the actual restrictive handler.
async function interruptions(page, url) {
  const visibility = (hidden) =>
    page.evaluate((value) => {
      Object.defineProperty(document, 'hidden', { configurable: true, value });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  const pause = async (route) => {
    const caught = Promise.withResolvers();
    const release = Promise.withResolvers();
    await page.route(
      url + route,
      async (handler) => {
        const response = await handler.fetch();
        caught.resolve(response.status());
        const deliver = await release.promise;
        if (deliver) await handler.fulfill({ response });
        else await handler.abort('failed');
      },
      { times: 1 }
    );
    return { caught: caught.promise, release: release.resolve };
  };
  const choose = async (tab, name) => {
    await tab.locator('#demo').click();
    await tab.locator('[data-case="' + name + '"]').click();
  };
  const block = await pause('case/corrected');
  await choose(page, 'corrected');
  assert.equal(await block.caught, 200);
  await clear(page, 'Checking the books…');
  await page.waitForFunction(() => document.querySelector('#status').textContent === 'Checking the books…');
  await visibility(true);
  await visibility(false);
  block.release(true);
  await ready(page);
  check(
    'recovery',
    (await shown(page, 'main')).includes('44 of 80'),
    'A quick tab switch does not repeat or lose a change'
  );

  const other = await page.context().newPage();
  await observe(other, url);
  await other.goto(url, { waitUntil: 'domcontentloaded' });
  await ready(other);
  const late = await pause('book/us-cfo');
  await page.locator('.pick').click();
  await page.locator('[data-book="us-cfo"]').click();
  assert.equal(await late.caught, 200);
  await choose(other, 'withdrawn');
  await clear(other, 'Permission withdrawn.');
  late.release(true);
  await clear(page, 'Permission withdrawn.');
  await other.close();

  for (const deliver of [true, false]) {
    const fresh = page.locator('.hold [data-case="fresh"]');
    if (deliver) {
      const starting = await pause('case/fresh');
      await fresh.focus();
      await page.keyboard.press('Enter');
      assert.equal(await starting.caught, 204);
      try {
        await clear(page, 'Checking the books…');
        check(
          'recovery',
          (await shown(page, '#scope')) === 'US fractional CFO' &&
            (await shown(page, 'main h1')) === 'US fractional CFO' &&
            (await fresh.getAttribute('aria-disabled')) === 'true',
          'The closed US example stays identified while awaiting the next one'
        );
      } finally {
        starting.release(true);
      }
    } else await fresh.click();
    await ready(page);
    check(
      'recovery',
      (await shown(page, '.pick')).includes('UK fractional CFO'),
      'Confirmed new example opens on UK'
    );
    const withdrawal = await pause('case/withdrawn');
    await choose(page, 'withdrawn');
    assert.equal(await withdrawal.caught, 200);
    await visibility(true);
    // Only this exact injected request may fail. Chromium also reports
    // its intentional abort on the console. Retain that evidence separately.
    droppedReply = deliver ? undefined : url + 'case/withdrawn';
    const failed = deliver ? null : page.waitForEvent('requestfailed', (r) => r.url() === droppedReply);
    withdrawal.release(deliver);
    if (failed) assert.equal((await failed).method(), 'POST');
    await page.locator('.hold[aria-busy="false"]').waitFor();
    droppedReply = undefined;
    await visibility(false);
    await clear(page, deliver ? 'Permission withdrawn.' : 'Withdrawal is unconfirmed.');
    if (!deliver) {
      await page.reload();
      await clear(page, 'Withdrawal is unconfirmed.');
      await page.locator('.hold [data-case="withdrawn"]').click();
      await clear(page, 'Permission withdrawn.');
    }
    check(
      'recovery',
      await page.locator('.hold [data-case="fresh"]').isVisible(),
      'Background withdrawal, received confirmation ' + deliver
    );
  }
}

async function stopService() {
  if (!service) return;
  const end = once(service, 'close');
  service.close();
  service.closeAllConnections();
  await end;
  service = undefined;
}

// Unlike a dropped confirmation, a request lost before the write leaves
// a readable journal. A normal read on reload would reveal the old result.
async function lostRequest(page, url) {
  const port = service.address().port;
  for (const disabled of [false, true]) {
    if (disabled)
      await page.addInitScript(() => {
        Object.defineProperty(window, 'sessionStorage', {
          get() {
            throw new Error('Storage disabled');
          },
        });
      });
    await page.locator('.hold [data-case="fresh"]').click();
    await ready(page);
    const name = folders.at(-1);
    droppedReply = url + 'case/withdrawn';
    await page.route(droppedReply, (r) => r.abort('failed'), { times: 1 });
    const failed = page.waitForEvent('requestfailed', (r) => r.url() === droppedReply);
    await page.locator('#demo').click();
    await page.locator('dialog [data-case="withdrawn"]').click();
    assert.equal((await failed).method(), 'POST');
    await clear(page, 'Withdrawal is unconfirmed.');
    droppedReply = undefined;
    const reads = [];
    const onRead = (request) => {
      if (request.url().startsWith(url + 'book/')) reads.push(request.method());
    };
    page.on('request', onRead);
    await page.reload();
    await clear(page, 'Withdrawal is unconfirmed.');
    await stopService();
    service = await serve({ port, resume: name, onOpen: (name) => folders.push(name) });
    await page.reload();
    await clear(page, 'Withdrawal is unconfirmed.');
    page.off('request', onRead);
    check('recovery', reads.length === 0, 'No read before reconfirmation, storage disabled ' + disabled);
    await page.locator('.hold [data-case="withdrawn"]').click();
    await clear(page, 'Permission withdrawn.');
    await page.reload();
    await clear(page, 'Permission withdrawn.');
  }
}

try {
  for (mode of ['offline', 'local']) {
    if (mode === 'local') service = await serve({ port: 0, onOpen: (name) => folders.push(name) });
    const url =
      mode === 'offline' ? pathToFileURL(source).href : 'http://127.0.0.1:' + service.address().port + '/';
    const page = await open(url);
    check(
      'identity',
      hashFile(source) === candidate && (await shown(page, '#example')).includes('Checkpoints'),
      candidate
    );
    await screens(page);
    await forcedColours(page);
    await repeatSelection(page);
    await returning(page);
    await withoutScript(url);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.pick').tap();
    await page.locator('[data-book="uk-cfo"]').tap();
    await ready(page);
    await page.locator('[data-checkpoint="2"]').tap();
    await journey(page);
    // The first journal reaches its limit during journey. Run extra retries
    // only after withdrawal has closed it and a separate example is open.
    await shortScreens(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await moveAfterRetry(page);
    if (mode === 'local') {
      await interruptions(page, url);
      await lostRequest(page, url);
    }
    await page.context().close();
    check('offline', result.errors.length === 0, JSON.stringify(result.errors).slice(0, 300));
    console.log(mode, engine, 'completed');
  }
  for (const [category, rows] of Object.entries(checks)) {
    for (const name of ['local', 'offline']) {
      assert.ok(
        rows.some((row) => row.mode === name),
        'Missing ' + name + ' ' + category
      );
    }
    assert.ok(
      rows.every((row) => row.ok),
      'Failed ' + category
    );
  }
  assert.equal(hashFile(source), candidate);
  assert.deepEqual(result.errors, []);
  result.passed = true;
} finally {
  await stopService();
  for (const name of new Set(folders)) rmSync(join(tmpdir(), name), { recursive: true, force: true });
  await browser.close();
  result.time = Date.now();
  if (evidence) {
    writeFileSync(join(out, 'runtime.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(out);
  } else rmSync(out, { recursive: true, force: true });
}
console.log(candidate, result.views.length + ' views', result.axe.length + ' accessibility scans');
