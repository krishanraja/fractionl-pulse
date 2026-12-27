import { expect, test, type Locator, type Page } from '@playwright/test';
import { reading } from '../scripts/fixtures/reading.mjs';
import { installFixtures, today } from './fixtures';

async function focusVisible(target: Locator) {
  await expect(target).toBeFocused();
  await expect.poll(() => target.evaluate(element => {
    const rect = element.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return hit === element || element.contains(hit);
  })).toBe(true);
}

async function openMethods(page: Page) {
  const trigger = page.getByRole('button', {name:'Sources and methods', exact:true});
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name:'Sources and methods' });
  await expect(dialog).toBeVisible();
  return {trigger,dialog};
}

test('all roles can be compared without editing a preference or equating dates with weeks', async ({page}) => {
  await page.setViewportSize({width:320, height:568});
  const data = await installFixtures(page);
  data.signals = data.signals.filter(s =>
    !(s.category === 'cfo' && s.source === 'adzuna' && s.date < '2026-12-16') &&
    !(s.category === 'cto' && s.date !== today && s.date >= '2026-12-16')
  );
  await page.goto('/');
  const menu = page.getByRole('button', { name:'My role' });
  await menu.focus();
  await page.keyboard.press('Enter');
  const table = page.getByRole('table',{name:'Weekly demand by role'});
  await expect(table.getByRole('rowheader')).toHaveCount(6);
  await expect(table.getByRole('row',{name:/Fractional CFO/})).toContainText('Sources changed');
  await expect(table.getByRole('row',{name:/Fractional CTO/})).toContainText('Limited history');
  await expect(table.getByRole('row',{name:/Interim CEO/})).toContainText('+7.0');
  expect(await page.evaluate(() => localStorage.getItem('fwi_role'))).toBeNull();
  expect(data.calls.filter(name=>name==='signals')).toHaveLength(1);
  await page.evaluate(() => document.documentElement.style.fontSize = '200%');
  await expect(table.getByRole('columnheader')).toHaveCount(4);
  await expect(table.getByRole('cell')).toHaveCount(18);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const picker = page.getByRole('combobox',{name:'Choose role'});
  await picker.selectOption({label:'Interim CEO'});
  await page.reload();
  await expect(picker).toHaveValue('Interim CEO');
  await page.goto('/?view=role&role=cto');
  await expect(picker).toHaveValue('Fractional CTO');
  await page.setViewportSize({width:1280,height:768});
  await expect(table).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('fwi_role'))).toBe('Interim CEO');
});

test('a reader can select the example directly or explicitly save a linked role without adding a history entry', async ({page}) => {
  await page.setViewportSize({width:375,height:667});
  const data = await installFixtures(page);
  await page.goto('/?view=role');
  const picker = page.getByRole('combobox',{name:'Choose role'});
  const roleLabel = page.locator('.pulse-role-heading-row .pulse-section-kicker');
  const saved = () => page.evaluate(() => localStorage.getItem('fwi_role'));
  await expect(picker).toHaveValue('');
  await expect(roleLabel).toHaveText('Example role');
  await expect(page.getByRole('heading',{name:'Fractional CFO', level:1})).toBeVisible();
  expect(await saved()).toBeNull();
  await picker.selectOption({label:'Fractional CFO'});
  await expect(roleLabel).toHaveText('Selected role');
  expect(await saved()).toBe('Fractional CFO');
  await page.getByRole('button',{name:'Ask',exact:true}).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('#ask-context span')).toHaveText('Fractional CFO');
  await page.keyboard.press('Escape');
  await page.goto('/?view=role&role=ceo');
  await expect(roleLabel).toHaveText('Role from link');
  await expect(picker).toHaveValue('Interim CEO');
  expect(await saved()).toBe('Fractional CFO');
  const choose = page.getByRole('button',{name:'Use as my role'});
  const history = await page.evaluate(() => window.history.length);
  await choose.focus();
  await choose.press('Enter');
  await expect(roleLabel).toHaveText('Selected role');
  await expect(choose).toHaveCount(0);
  await expect(picker).toBeFocused();
  expect(await page.evaluate(() => window.history.length)).toBe(history);
  await page.goto('/?view=role');
  await expect(picker).toHaveValue('Interim CEO');
  expect(data.asks).toHaveLength(0);
});

test('role comparison recovers from a lost second-page count without treating it as an empty week', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  const data = await installFixtures(page);
  data.roleCap = 60;
  data.roleLostCount = true;
  await page.goto('/?view=role&role=cfo');
  const table = page.getByRole('table',{name:'Weekly demand by role'});
  const retry = page.getByRole('button',{name:'Retry role comparison'});
  await expect(retry).toBeVisible();
  await expect(table).toHaveCount(0);
  expect(data.calls.filter(r=>r==='signals')).toHaveLength(4);
  data.roleLostCount = false;
  await retry.focus();
  await page.keyboard.press('Enter');
  await expect(table.getByRole('row',{name:/Fractional CFO/})).toContainText('+7.0');
  await expect(table.getByRole('rowheader')).toHaveCount(6);
  expect(data.calls.filter(r=>r==='signals')).toHaveLength(7);
});

test('short screens leave room for the evidence and keep keyboard focus inside', async ({page}) => {
  await page.setViewportSize({width:320,height:300});
  await installFixtures(page);
  await page.goto('/');
  await expect(page.getByRole('button',{name:'Copy citation'})).toBeVisible();
  const {dialog,trigger} = await openMethods(page);
  for (const [width,height,scale] of [[320,300,200],[667,260,175],[390,844,100]]) {
    await page.setViewportSize({width,height});
    await page.evaluate(size => {document.documentElement.style.fontSize=size+'%'}, scale);
    await expect.poll(() => dialog.evaluate(el=>Math.round(el.getBoundingClientRect().height))).toBe(height);
    const footer = dialog.locator('.pulse-method-footer');
    const scroll = dialog.locator('.pulse-method-scroll');
    await expect.poll(async ()=>(await footer.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect((await scroll.boundingBox())!.height).toBeGreaterThanOrEqual(88);
    expect(await footer.evaluate(e=>e.getBoundingClientRect().bottom<=innerHeight+1)).toBe(true);
    await expect(footer.getByRole('link',{name:'Read the full methodology'})).toHaveAttribute('href','/methodology');
    const current = footer.getByRole('link',{name:'View the current raw data'});
    await expect(current).toHaveAttribute('href',/fwi-api\/current$/);
    expect(await current.innerText()).toMatch(/current\s+raw\s+data/i);
    expect(await dialog.locator('.pulse-method-bands > div').evaluateAll(rows => rows.every(row => {
      const text = row.querySelector('strong')!;
      const range = document.createRange();
      range.selectNodeContents(text);
      const rect = range.getBoundingClientRect(), p = row.querySelector('p')!.getBoundingClientRect();
      return rect.bottom <= p.top + 1 || p.left >= rect.right + 4;
    }))).toBe(true);
  }
  const close = dialog.getByRole('button',{name:'Close sources and methods'});
  await close.focus();
  for(let i=0; i<14; i++){
    await page.keyboard.press('Tab');
    await expect.poll(()=>dialog.evaluate(d=>d.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await focusVisible(trigger);
});

test('manual citation on a clipboard refusal preserves a dated link and discloses gaps', async ({ page }) => {
  await page.setViewportSize({width:375,height:667});
  const state = await installFixtures(page);
  state.scores = state.scores.filter((_, n) => n!==3 && n!==30);
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
    value: {writeText: async () => { throw new DOMException('Denied', 'NotAllowedError') }},
  }));
  await page.goto('/');
  const main = page.getByRole('main');
  await expect(main.getByText('No 30-day comparison', {exact:true}).filter({visible:true})).toBeVisible();
  const figure = page.getByRole('figure');
  await expect(figure.getByText('6 of 7 readings')).toBeVisible();
  // Each day keeps its own row. The missing day is an empty row, never joined to its neighbours.
  await expect(figure.locator('.pl-row-day')).toHaveCount(7);
  await expect(figure.locator('.pl-row-day.is-gap')).toHaveCount(1);
  await expect(figure.locator('.pl-row-day.is-gap .pl-mark')).toHaveCount(0);
  await expect(figure.locator('.pl-row-day:not(.is-gap) .pl-mark-dot')).toHaveCount(6);
  const cite = page.getByRole('region', {name:'Citation'});
  await cite.getByRole('button',{name:'Copy citation'}).press('Enter');
  const fallback = cite.getByRole('textbox');
  await expect(fallback).toBeFocused();
  await expect(fallback).toHaveValue(/49 \(band 44 to 54\), Stable, as of 22 December 2026\. Data coverage 93%/);
  expect(await fallback.evaluate((t: HTMLTextAreaElement)=>t.selectionStart===0&&t.selectionEnd===t.value.length)).toBe(true);
  const citation = await fallback.inputValue();
  expect(citation.endsWith('?week='+today)).toBe(true);
  for (const width of [1280, 390]) {
    await page.setViewportSize({width,height:800});
    await expect(figure).toHaveClass(width === 390 ? /pulse-mobile-trend/ : /pulse-timeline/);
    await expect(fallback).toHaveValue(citation);
    await expect(fallback).toBeFocused();
    expect(await fallback.evaluate((t: HTMLTextAreaElement)=>t.selectionStart===0&&t.selectionEnd===t.value.length)).toBe(true);
    await expect(page.locator('main figure')).toHaveCount(1);
  }
  await page.goto('/?week='+today);
  await expect(page.getByText('Reading for '+today+'.')).toBeVisible();
  await expect(page.getByRole('button',{name:'Ask',exact:true})).toBeDisabled();
  await page.getByRole('button',{name:'View latest'}).click();
  await expect(page.getByRole('button',{name:'Ask',exact:true})).toBeEnabled();
  await expect(main).toBeFocused();
});

test('a denied clipboard keeps the selected citation clear of both phone bars, including a repeat', async ({ page }) => {
  await page.setViewportSize({width:320,height:568});
  const state = await installFixtures(page);
  state.scores = state.scores.slice(6);
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
    value: {writeText: async () => { throw new DOMException('Denied','NotAllowedError'); }},
  }));
  await page.goto('/');
  const copy = page.getByRole('button',{name:'Copy citation'});
  const field = page.getByRole('region', {name:'Citation'}).getByRole('textbox');
  for (const height of [568,568,256]) {
    await page.setViewportSize({width:320,height});
    await page.evaluate(()=>window.scrollTo(0,0));
    await copy.press('Enter');
    await focusVisible(field);
    await expect(field).toHaveValue(/^Historical reading\..*week=2026-12-16$/);
    await expect.poll(()=>field.evaluate((e:HTMLTextAreaElement)=>{
      const rect=e.getBoundingClientRect();
      const header=document.querySelector('.pulse-product-header')!.getBoundingClientRect();
      const nav=document.querySelector('.pulse-mobile-bottom-nav')!.getBoundingClientRect();
      return rect.top>=header.bottom && rect.bottom<=nav.top && e.selectionStart===0 && e.selectionEnd===e.value.length;
    })).toBe(true);
  }
});

test('a stopped response shows no invented answer and a complete retry reuses the whole prompt', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  const data=await installFixtures(page);
  data.interrupt=true;
  await page.goto('/?view=role&role=cto');
  const ask=page.getByRole('button',{name:'Ask',exact:true});
  await ask.click();
  const dialog=page.getByRole('dialog');
  const input=dialog.getByLabel('What are you deciding?');
  const send=dialog.getByRole('button',{name:'Ask the Index',exact:true});
  const question='A'.repeat(280);
  await input.fill(question);
  await input.press('Enter');
  await expect(dialog.getByRole('alert')).toContainText(/verify a complete answer/);
  const answer=dialog.getByRole('region',{name:'Answer'});
  await expect(answer).toBeFocused();
  await expect(answer).toHaveAccessibleDescription(/verify a complete answer.*question is still here/);
  await expect(input).toHaveValue(question);
  await expect(dialog.locator('dd')).toHaveCount(0);
  expect(data.asks).toEqual([{role:'Fractional CTO',situation:question}]);
  data.interrupt=false;
  await send.click();
  await expect(answer).toContainText('No daily Adzuna comparison was published for Fractional CTO');
  await expect(answer).toBeFocused();
  await expect(answer).toHaveAccessibleDescription(/No daily Adzuna comparison was published for Fractional CTO/);
  await expect(dialog.locator('dd')).toHaveCount(3);
  expect(data.asks).toHaveLength(2);
  await page.keyboard.press('Escape');
  await focusVisible(ask);
});

test('Ask describes a delayed result without reclaiming focus from Close', async ({page}) => {
  await page.setViewportSize({width:390,height:740});
  const data = await installFixtures(page);
  let release!: () => void;
  data.pauseAnswer = new Promise(resolve => { release = resolve; });
  await page.goto('/');
  await page.getByRole('button',{name:'Ask',exact:true}).click();
  const dialog = page.getByRole('dialog');
  const answer = dialog.getByRole('region',{name:'Answer'});
  const close = dialog.getByRole('button',{name:'Close Ask the Index'});
  try {
    await dialog.getByLabel('What are you deciding?').press('Enter');
    await expect(answer).toBeFocused();
    await expect(answer).toHaveAccessibleDescription(/preparing your answer/);
    await close.focus();
  } finally {
    release();
  }
  await expect(answer.locator('dd')).toHaveCount(3);
  await expect(answer).toHaveAccessibleDescription(/49 .*44 to 54/);
  await expect(close).toBeFocused();
  await close.press('Enter');
  await expect(dialog).toHaveCount(0);
});

test('Ask keeps the submitted role through changes in another tab, including the overall market', async ({page,context}) => {
  await page.setViewportSize({width:390,height:740});
  const data = await installFixtures(page);
  await page.goto('/?view=role');
  const second = await context.newPage();
  await installFixtures(second);
  await second.goto('/?view=role');
  const picker = second.getByRole('combobox', {name:'Choose role'});
  const underlying = page.locator('.pulse-role-select-label select');
  const dialog = page.getByRole('dialog');
  const input = dialog.getByLabel('What are you deciding?');
  const label = dialog.locator('#ask-context span');
  const fact = dialog.locator('dd').first();
  await page.getByRole('button',{name:'Ask',exact:true}).click();
  await input.fill('Is it a good time to look for work?');
  await input.press('Enter');
  await expect(fact).toContainText('FWI was 49');
  await picker.selectOption({label:'Fractional CTO'});
  await expect(underlying).toHaveValue('Fractional CTO');
  await expect(label).toHaveText('Overall market');
  await expect(fact).not.toContainText('Adzuna');

  let release!: () => void;
  data.pauseAnswer = new Promise(resolve => { release = resolve; });
  await input.fill('Would it be a good time to take a new contract?');
  await expect(label).toHaveText('Fractional CTO');
  await input.press('Enter');
  await expect(dialog.getByText('Stop request')).toBeVisible();
  await picker.selectOption({label:'Fractional CRO'});
  await expect(underlying).toHaveValue('Fractional CRO');
  await expect(label).toHaveText('Fractional CTO');
  release();
  await expect(fact).toContainText('Fractional CTO');
  await picker.selectOption({label:'Interim CEO'});
  await expect(underlying).toHaveValue('Interim CEO');
  await expect(label).toHaveText('Fractional CTO');
  await expect(fact).toContainText('Fractional CTO');
  await dialog.getByRole('button',{name:'Ask the Index',exact:true}).click();
  await expect.poll(() => data.asks.length).toBe(3);
  await expect(fact).toContainText('Fractional CTO');
  await input.fill('As a CFO, how should I check my pipeline?');
  await expect(label).toHaveText('Fractional CFO');
  await expect(fact).toHaveCount(0);
  await input.press('Enter');
  await expect(fact).toContainText('18% above');
  await picker.selectOption({label:'Fractional CMO'});
  await expect(underlying).toHaveValue('Fractional CMO');
  await expect(label).toHaveText('Fractional CFO');
  await expect(fact).toContainText('Fractional CFO');
  await input.fill('What about interim CEOs?');
  await expect(label).toHaveText('Interim CEO');
  await input.press('Enter');
  await expect(fact).toContainText('12% below');
  await input.fill('Compare CTOs and CMOs.');
  await expect(label).toHaveText('Overall market');
  await input.press('Enter');
  await expect(fact).toContainText('FWI was 49');
  await expect(fact).not.toContainText('Adzuna');
  expect(data.asks.map(a => a.role)).toEqual([null,'Fractional CTO','Fractional CTO','Fractional CFO','Interim CEO',null]);
  await second.close();
});

test('a changed reading preserves the draft across a failed check and a stale reply, then waits for consent', async ({page}) => {
  await page.setViewportSize({width:390,height:740});
  const data = await installFixtures(page);
  data.conflict = true;
  await page.goto('/?view=role&role=cto');
  await page.getByRole('button',{name:'Ask',exact:true}).click();
  const dialog = page.getByRole('dialog');
  const input = dialog.getByLabel('What are you deciding?');
  const send = dialog.getByRole('button',{name:'Ask the Index',exact:true});
  const refresh = dialog.getByRole('button',{name:'Refresh reading'});
  const answer = dialog.getByRole('region',{name:'Answer'});
  const question = 'Should I take a second assignment?';
  await input.fill(question);
  await input.press('Enter');
  await expect(dialog.getByRole('alert')).toContainText('The reading changed');
  await expect(send).toBeDisabled();
  data.failRead = true;
  await refresh.click();
  await expect(dialog.getByRole('alert')).toContainText('couldn’t verify the latest');
  await expect(input).toHaveValue(question);
  await expect(send).toBeDisabled();
  data.failRead = false;
  const edit = question + ' I have another option.';
  await input.fill(edit);
  await input.press('Enter');
  await refresh.click();
  await expect(dialog.getByRole('alert')).toContainText('still unavailable');
  await expect(input).toHaveValue(edit);
  await expect(send).toBeDisabled();
  data.conflict = false;
  const fresh = reading(today, {shift:2});
  data.scores[0] = fresh;
  await refresh.focus();
  await refresh.press('Enter');
  await expect(answer).toContainText(`Updated reading for ${today}. The FWI is ${fresh.overall_score}`);
  await expect(answer).toBeFocused();
  await expect(input).toHaveValue(edit);
  await expect(send).toBeEnabled();
  await expect(dialog.locator('dd')).toHaveCount(0);
  expect(data.asks).toHaveLength(1);
  await input.press('Enter');
  await expect(dialog.locator('dd').first()).toContainText(`FWI was ${fresh.overall_score}`);
  expect(data.asks).toEqual([question,edit].map(situation => ({role:'Fractional CTO',situation})));
});

test('Ask ignores a late check after closing and recognises a corrected prior at the same headline', async ({page}) => {
  await page.setViewportSize({width:375,height:667});
  const data = await installFixtures(page);
  data.conflict = true;
  await page.goto('/');
  const trigger = page.getByRole('button',{name:'Ask',exact:true});
  const dialog = page.getByRole('dialog');
  const input = dialog.getByLabel('What are you deciding?');
  const refresh = dialog.getByRole('button',{name:'Refresh reading'});
  await trigger.click();
  await input.fill('How does demand compare?');
  await input.press('Enter');
  await expect(refresh).toBeVisible();
  let release!: () => void;
  data.pauseRead = new Promise(resolve => { release = resolve; });
  const headline = page.locator('#pulse-main > [role=status]').first();
  await refresh.click();
  await expect(dialog.getByText('Checking the latest reading…')).toBeVisible();
  await dialog.getByRole('button',{name:'Close Ask the Index'}).click();
  await trigger.click();
  await input.fill('Would I get useful context from the index?');
  await expect(headline).toContainText('Refreshing index');
  release();
  await expect(headline).toContainText('49, Stable');
  await expect(input).toHaveValue('Would I get useful context from the index?');
  await expect(dialog.getByRole('region',{name:'Answer'})).toHaveCount(0);
  await input.press('Enter');
  await expect(refresh).toBeVisible();
  expect(data.asks).toHaveLength(2);
  data.conflict = false;
  data.scores[30] = reading('2026-11-22', {shift:2});
  await refresh.click();
  await expect(dialog.getByRole('status')).toContainText('The FWI is 49');
  expect(data.asks).toHaveLength(2);
  await input.press('Enter');
  await expect(dialog.locator('dd').first()).toContainText('It was 51 on 2026-11-22.');
  expect(data.asks).toHaveLength(3);
});

test('the proposed partner application leaves out records, fees and personal data', async ({page}) => {
  const data=await installFixtures(page);
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  const menu=page.getByRole('button',{name:'Open navigation'});
  await menu.click();
  await page.getByRole('link',{name:'Partner access'}).click();
  await expect(page).toHaveURL(/\/pricing#partner$/);
  const apply=page.getByRole('link',{name:'Apply as a partner by email'});
  await expect(apply).toBeInViewport();
  const proposal = page.locator('#partner');
  await expect(proposal.getByText('Proposed 90-day pilot')).toBeInViewport();
  await expect(proposal.getByText(/If coverage or privacy checks fail, review data gaps only. No peer figures./)).toBeInViewport();
  await expect(page.getByText('Do not send records, personal details or fees.').first()).toBeVisible();
  const next=new URL((await apply.getAttribute('href'))!);
  expect(next.protocol).toBe('mailto:');
  expect(next.searchParams.get('body')).toContain('leave out names of clients or candidates, placement records, fees and attachments');
  await expect(page.getByText('The pilot is a proposed offer.',{exact:false})).toBeVisible();
  expect(data.asks).toHaveLength(0);
  // End at the reviewable hand-off. No mail client or real recipient.
});

test('layout changes preserve an unsubmitted question and the chosen role', async ({page}) => {
  await page.setViewportSize({width:1440, height:900});
  const state = await installFixtures(page);
  await page.goto('/');
  const select = page.getByRole('combobox', {name:'Choose role'});
  await select.selectOption({label:'Fractional COO'});
  const prompt = page.locator('#pulse-ask-question');
  await prompt.fill('Check my renewal against current evidence');
  await page.setViewportSize({width:390, height:844});
  await expect(page.locator('.pulse-mobile-score')).toBeVisible();
  await expect(page.locator('.pulse-ask-panel')).toHaveCount(0);
  await page.setViewportSize({width:1280, height:720});
  await expect(prompt).toHaveValue('Check my renewal against current evidence');
  await expect(select).toHaveValue('Fractional COO');
  await expect(page.locator('main figure')).toHaveCount(1);
  expect(state.asks).toHaveLength(0);
  expect(state.calls.filter(k=>k==='fwi_scores')).toHaveLength(1);
});

test('closing explanations after rotation restores focus to a visible control', async ({page}) => {
  await page.setViewportSize({width:390, height:844});
  await installFixtures(page);
  await page.goto('/');
  await expect(page.getByRole('button', {name:'Copy citation'})).toBeVisible();
  const {dialog} = await openMethods(page);
  const section = dialog.locator('summary').filter({hasText:'Sources and weightings'});
  await section.focus();
  await page.keyboard.press('Enter');
  await expect(dialog.locator('details[open]')).toHaveCount(1);
  await page.setViewportSize({width:1280, height:780});
  await expect(page.locator('nav.pl-views')).toBeVisible();
  await expect(page.locator('.pulse-method-sheet')).toBeVisible();
  await expect(dialog.locator('details[open]')).toHaveCount(1);
  await focusVisible(section);
  await page.keyboard.press('Escape');
  await focusVisible(page.locator('.pulse-provenance-link'));
  const ask = page.getByRole('button', {name:'Ask the Index',exact:true});
  await ask.focus();
  await page.keyboard.press('Enter');
  const field = page.getByLabel('What are you deciding?');
  await expect(field).toBeVisible();
  await field.fill('Should I change my hiring plan?');
  await page.setViewportSize({width:390, height:844});
  await expect(page.locator('.pulse-mobile-score')).toBeVisible();
  await expect(field).toHaveValue('Should I change my hiring plan?');
  await page.keyboard.press('Escape');
  await focusVisible(page.getByRole('button',{name:'Ask',exact:true}));
});

for (const width of [390, 1440]) {
  test(`keyboard focus announces the destination, never the previous reading at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await installFixtures(page);
    const main = page.getByRole('main');
    // Inspect the DOM at the instant focus enters the region. A later
    // assertion alone cannot catch an announcement made before the route changed.
    await page.addInitScript(() => {
      document.addEventListener('focusin', event => {
        const target = event.target;
        if (!(target instanceof HTMLElement) || target.id !== 'pulse-main') return;
        const id = target.getAttribute('aria-describedby');
        target.dataset.spokenOnEntry = [
          target.getAttribute('aria-label'),
          id && document.getElementById(id)?.textContent,
        ].filter(Boolean).join(' ');
      });
    });
    await page.goto('/');
    await expect(main.getByRole('heading', { level: 1 })).toBeVisible();
    const open = async (name: string, announcement: string, menu = false) => {
      if (menu && width < 1024) await page.getByRole('button', { name: 'Open navigation' }).press('Enter');
      await page.getByRole('button', { name, exact: true }).press('Enter');
      await expect(main).toBeFocused();
      await expect(main).toHaveAttribute('data-spoken-on-entry', announcement);
    };
    await open('My role', 'Example role, Fractional CFO');
    await open('Index', 'Fractional Working Index 49, Stable, as of 2026-12-22');
    await open('Signals', 'Signal register', true);
    await open(width < 1024 ? 'Source status' : 'Sources', 'Source status', true);
    await open(width < 1024 ? 'Interpretation' : 'Interpret the index', 'Interpretation', true);
    await page.goto('/?view=role&role=cto');
    const heading = main.getByRole('heading', { name: 'Fractional CTO', level: 1 });
    await expect(heading).toBeVisible();
    await open('Index', 'Fractional Working Index 49, Stable, as of 2026-12-22');
    await open('My role', 'Role from link, Fractional CTO');
    await page.getByRole('button', { name: 'Use as my role' }).press('Enter');
    await expect(main).toHaveAccessibleName('Selected role, Fractional CTO');
    await page.goto('/?week=2026-12-21');
    await expect(main).toHaveAccessibleDescription(/as of 2026-12-21/);
    await page.getByRole('button', { name: 'View latest' }).press('Enter');
    await expect(main).toBeFocused();
    await expect(main).toHaveAttribute('data-spoken-on-entry', /^Fractional Working Index( 49, Stable, as of 2026-12-22)?$/);
    await expect(main).toHaveAccessibleDescription('49, Stable, as of 2026-12-22');
  });
}
