// Local, repeatable interaction and layout checks for the comparison study.
// Route the exact file under test from memory. Never load external resources.
import { chromium } from '@playwright/test';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const origin = 'http://127.0.0.1:3615/review.html';
const views = ['a','b','c'];
const layout = () => {
  const rect = el => el.getBoundingClientRect();
  const visible = el => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && rect(el).height > 0;
  const all = selectors => [...document.querySelectorAll(selectors)].filter(visible);
  const title = document.querySelector('h1');
  const sheet = document.querySelector('#page');
  const open = document.querySelector('dialog[open]');
  const controls = all(open ? 'dialog button' : 'button, summary');
  const outside = el => rect(el).left < -1 || rect(el).right > innerWidth + 1;
  const collision = (el, other) => {
    const a=rect(el), b=rect(other);
    return Math.min(a.right,b.right)-Math.max(a.left,b.left)>1 && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1;
  };
  const desc = el => el.tagName.toLowerCase() + ' ' + (el.innerText || el.className).toString().slice(0,38);
  const overlap = list => list.filter((el,i) => list.slice(i+1).some(other =>
    !el.contains(other) && !other.contains(el) && collision(el,other))).map(desc);
  const clipped = all('button,summary,th,td,h1,h2,h3,p,.brand b,caption,.dot span,.axis>div span,.totals strong,.cp-pair strong')
    .filter(el => !el.closest('.sr') && !(el.closest('thead') && getComputedStyle(el.closest('thead')).clipPath!=='none') && (outside(el) || el.scrollWidth > el.offsetWidth+2 ||
      getComputedStyle(el).textOverflow === 'ellipsis')).map(desc);
  const nested = all('body *').filter(el => !el.closest('dialog') &&
    /scroll|auto/.test(getComputedStyle(el).overflowY) && el.scrollHeight>el.clientHeight+1).map(desc);
  const images = all('.brand img').map(el => !!el.naturalWidth && el.complete && !outside(el) &&
    Math.abs(rect(el).height-(rect(el).width-2*parseFloat(getComputedStyle(el).paddingLeft))*
      el.naturalHeight/el.naturalWidth-2*parseFloat(getComputedStyle(el).paddingTop))<2);
  const splitWords = [];
  // Detect accidental letter stacks from collapsed columns, including a
  // table caption when the grid becomes a list at large text settings.
  const walker = document.createTreeWalker(open || document.body,NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node=walker.nextNode()) {
    const el = node.parentElement;
    if (!el || !visible(el) || el.closest('.sr,script,style,.skip') ||
        (el.closest('thead') && getComputedStyle(el.closest('thead')).clipPath !== 'none')) continue;
    for (const word of node.nodeValue.matchAll(/[a-zA-Z]{3,}/g)) {
      range.setStart(node,word.index);
      range.setEnd(node,word.index+word[0].length);
      if (new Set([...range.getClientRects()].map(r=>Math.round(r.y))).size>1) splitWords.push(word[0]);
    }
  }
  const broken = all('.totals strong,.cp-pair strong,.dot span,.axis>div span').filter(el =>
    rect(el).height > 1.7 * parseFloat(getComputedStyle(el).fontSize)).map(desc);
  return {
    width: innerWidth, scroll: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight,
    clips: clipped, nested, images, broken:[...broken,...splitWords], title: title.innerText, main: document.querySelectorAll('main').length,
    hits: controls.filter(el => rect(el).width<43.9 || rect(el).height<43.9).map(desc),
    collisions: [...overlap(controls),...overlap(all('.dot span,.axis>div span,.cp-gap,.cp-day'))],
    content: (open||sheet).innerText, semantic: document.querySelectorAll('h1').length,
    size: parseFloat(getComputedStyle(document.documentElement).fontSize),
    box: open ? { top: rect(open).top, bottom: rect(open).bottom, height: innerHeight } : null,
    motion: controls.every(el => getComputedStyle(el).transitionDuration === '0s'),
  };
};

export { layout };

export async function inspect({ path, candidate, nonce, out, profile, hashFile }) {
  const checks = Object.fromEntries(profile.readiness.map(key => [key, []]));
  const result = { candidate, nonce, checks, views: [], scrollContexts: 1, errors: [], scroll: [], axe: [] };
  const check = (key, ok, detail) => checks[key].push({ ok: !!ok, proof: detail });
  const source = readFileSync(path);
  const systemChrome = existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined;
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || systemChrome });
  result.browser = browser.version();
  const verify = async (page, id, reduced = true) => {
    const r = await page.evaluate(layout);
    if (r.nested.length) result.scrollContexts += r.nested.length;
    check('viewport', r.width === r.scroll && !r.clips.length && !r.collisions.length, id + ' '+
      JSON.stringify([r.scroll, r.clips, r.collisions]));
    check('targets', !r.hits.length, id + ' undersized ' + JSON.stringify(r.hits));
    check('typography', !r.broken.length, id + ' split figures ' + JSON.stringify(r.broken));
    check('brand', r.images.length===1 && r.images.every(Boolean), id + ' ' + r.images.join(','));
    check('copy', r.title && !/lorem ipsum|TODO|undefined|NaN|debug mode|TBD/i.test(r.content), id+' '+r.title);
    if (reduced) check('motion', r.motion, id + ' reduced motion');
    if (r.box) check('shallow', r.box.top >= -1 && r.box.bottom <= r.box.height+1, id + ' ' + JSON.stringify(r.box));
    check('semantics', r.main === 1 && r.semantic === 1, id + ' single H1 and main');
    return r;
  };
  const capture = async (page, file) => {
    await page.screenshot({ path: join(out,file), fullPage:!(await page.locator('dialog[open]').count()), animations:'disabled' });
    return {file,digest:hashFile(join(out,file))};
  };
  const scan = async (page,id) => {
    if (!(await page.evaluate(() => !!window.axe))) {
      await page.addScriptTag({content:readFileSync(join(import.meta.dirname,'../node_modules/axe-core/axe.min.js'),'utf8')});
    }
    const summary = await page.evaluate(async () => {
      const results = await window.axe.run(document, {
        runOnly: {type:'tag', values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']},
      });
      return { version:results.testEngine.version, violations:results.violations.map(v =>
        [v.id,v.nodes.map(n=>[n.target,n.failureSummary])]), manual:results.incomplete.map(v=>[v.id,v.nodes.map(n=>[n.target,n.failureSummary])]) };
    });
    result.axe.push({id,...summary});
    check('contrast', !summary.violations.some(([key]) => key.includes('contrast')), id+' contrast');
    check('semantics', !summary.violations.length, id+' '+JSON.stringify(summary.violations).slice(0,280));
  };
  const open = async (width,height,reduced=true) => {
    const page = await browser.newPage({ viewport:{ width,height }, hasTouch:width<900, locale:'en-GB',
      reducedMotion:reduced?'reduce':'no-preference', serviceWorkers:'block' });
    page.setDefaultTimeout(5000);
    page.on('pageerror', e => result.errors.push(e.message));
    page.on('console', m => { if(m.type()==='error')result.errors.push(m.text().slice(0,180)); });
    await page.route('**/*', route => {
      if (route.request().url()===origin) return route.fulfill({ contentType:'text/html; charset=utf-8',body:source });
      result.errors.push('Unexpected network request');
      return route.abort();
    });
    await page.goto(origin);
    await page.locator('main').waitFor();
    return page;
  };
  try {
    check('identity', hashFile(path)===candidate && !/SYN-M\d|sourceRow|feeBand/.test(source.toString()), candidate);
    const page=await open(390,844);
    for (const width of [...profile.widths,360,640,790,897,909,1193,1536]) {
      const height=width===320?640:width<700?844:width===1024?720:900;
      await page.setViewportSize({width,height});
      for (const direction of views) {
        const id=direction+'-'+width;
        const start=performance.now();
        await page.locator('[data-direction="'+direction+'"]').click();
        const r=await verify(page,id);
        check('controls', r.content.includes('50%') && r.content.includes('65%') && r.content.includes('40 of 80') &&
          r.content.includes('260 of 400') && r.content.includes('21 Dec 2026'), id+' date, counts and shares');
        const delay=Math.round(performance.now()-start);
        const screen=await capture(page,id+'.png');
        result.views.push({width,height,direction,checked:true,actionAndInspectionMs:delay,...screen});
        if([320,390,1280].includes(width))await scan(page,id);
      }
    }
    await page.addStyleTag({content:'html {font-size:200%}'});
    for (const width of [320,390,640,768,1024,1280]) {
      await page.setViewportSize({width,height:650});
      for (const direction of views) {
        const id=direction+'-'+width+'-text200';
        await page.click('[data-direction="'+direction+'"]');
        const r=await verify(page,id);
        check('zoom', r.size>=32 && r.width===r.scroll && !r.broken.length && !r.collisions.length,id);
        if(width===320) {
          await capture(page,id+'.png');
          if(direction==='b') await page.click('summary');
          else await page.click('[data-open="proof"]');
          await verify(page,id+' details');
          await capture(page,id+'-proof.png');
          if(direction==='b')await page.click('summary');
          else await page.keyboard.press('Escape');
          for (const picker of ['#demo','[data-open="books"]',...(direction==='b'?['[data-open="days"]']:[])]) {
            await page.locator(picker).first().click();
            await verify(page,id+' '+picker);
            await page.keyboard.press('Escape');
          }
        }
      }
    }
    await page.close();
    await exercise({open,verify,scan,result,check,capture});
    check('offline', !result.errors.length, JSON.stringify(result.errors));
  } catch (error) {
    result.errors.push(error.message);
    check('controls',false,'Interaction interrupted. '+error.stack);
  } finally { await browser.close(); }
  return result;
}

async function exercise({open,verify,scan,result,check,capture}) {
  for (const [width, height, reduced] of [[390,530,true],[1280,680,false],[844,390,true]]) {
    const page=await open(width,height,reduced);
    const press=key => page.keyboard.press(key);
    const focus=target => page.locator(target).first().focus();
    const activate=async target => {
      if(width<900) await page.locator(target).first().tap();
      else { await focus(target); await press('Enter'); }
    };
    const dialogOpen=()=>page.locator('dialog').isVisible();
    const active=target => page.evaluate(sel=>document.activeElement.matches(sel),target);
    const scrollPosition=()=>page.evaluate(()=>({ y:scrollY, height:innerHeight,
      above:document.elementFromPoint(innerWidth*.55,12)?.textContent?.slice(0,48),
      below:document.elementFromPoint(innerWidth*.55,innerHeight-32)?.textContent?.slice(0,48) }));
    const wheel=async amount=>{
      await page.mouse.move(width/2,height/2);
      await page.mouse.wheel(0,amount);
      await page.waitForFunction(forward=>forward?scrollY>0:scrollY===0,amount>0);
      return scrollPosition();
    };
    for (const d of views) {
      const id=d+' '+width;
      await activate('[data-direction="'+d+'"]');
      await page.keyboard.press('Control+Home');
      await page.waitForFunction(()=>scrollY===0);
      const start=await scrollPosition();
      const forward=await wheel(2200);
      const reverse=await wheel(-2400);
      result.scroll.push({id,start,forward,reverse});
      check('forward', forward.y>start.y && forward.below!==start.below,id+' scroll '+forward.y);
      check('reverse',reverse.y===start.y && reverse.above===start.above,id+' back to '+reverse.y);
      if (d==='c') {
        await focus('[data-checkpoint="2"]');
        await press('ArrowLeft');
        check('keyboard',await active('[data-checkpoint="1"]') &&
          (await page.locator('main').innerText()).includes('20 of 80'),id+' checkpoint left');
        await capture(page,'day14-'+width+'.png');
        await press('Home');
        check('controls',(await page.locator('#closeup').innerText()).includes('Level with peers'),id+' day 7 parity');
        await press('End');
      }
      if (d==='b') {
        await activate('[data-open="days"]'); await activate('[data-day="1"]');
        check('controls',(await page.locator('h1').innerText()).includes('25%'),id+' select fortnight');
        await activate('[data-open="days"]'); await activate('[data-day="2"]');
        await activate('summary');
        check('controls',await page.locator('#numbers table').isVisible(),id+' expands evidence');
        await verify(page,id+' evidence',reduced);
        await scan(page,id+' evidence');
        await activate('summary');
      } else {
        await focus('[data-open="proof"]'); await press('Enter');
        check('keyboard',await dialogOpen() && await active('.close'),id+' initial focus');
        await press('Shift+Tab');
        check('keyboard',await active('dialog *'),id+' backwards inside modal');
        await press('Tab');
        check('keyboard',await active('.close'),id+' forward to start');
        await verify(page,id+' evidence',reduced);
        await scan(page,id+' evidence');
        await capture(page,'proof-'+d+'-'+width+'.png');
        await press('Escape');
        check('keyboard',!(await dialogOpen()) && await active('[data-open="proof"]'),id+' escape return');
      }
      const pick=async key=>{
        if(d!=='a'||width<900)await activate('#page [data-open="books"]');
        await activate((await dialogOpen()?'dialog ':'#page ')+'[data-book="'+key+'"]');
        return verify(page,id+' '+key,reduced);
      };
      for(const [choice,match] of [['us-cfo','70%'],['us-cto','60%'],['uk-cto',''],['uk-coo',''],['us-ceo','']]) {
        const r=await pick(choice);
        if(match)check('controls',r.content.includes(match),id+' '+choice);
        else {
          const ax=await page.locator('main').ariaSnapshot();
          check('suppression',r.content.includes('Comparison withheld') && !/of \d+|\d+%|percentage points|SYN-|FX0/.test(ax+r.content),
            id+' suppressed '+choice);
        }
      }
      await scan(page,id+' withheld');
      await capture(page,d+'-withheld-'+width+'.png');
      await activate('.hold .cta');
      await verify(page,id+' picker',reduced);
      await activate('dialog [data-book="uk-cfo"]');
      check('recovery',(await page.locator('main').innerText()).includes('50%'),id+' after withheld');
      const change=async name=>{
        await activate('#demo');
        const btn='[data-case="'+name+'"]';
        if(name==='corrected')await verify(page,id+' simulation',reduced);
        await activate(btn);
        const pending=await page.locator('main').innerText();
        check('suppression',!/\d+%|of \d+|percentage points/.test(pending) && pending.includes('Checking'),id+' pending '+name);
        await page.locator('[aria-busy="true"]').waitFor({state:'detached'});
      };
      if(width!==844) {
        await change('corrected');
        check('controls',(await page.locator('main').innerText()).includes('55%'),id+' correction');
        await activate('[data-open="revision"]');
        check('controls',(await page.locator('dialog').innerText()).includes('44 of 80'),id+' earlier and corrected');
        await press('Escape');
        if(width===390)await capture(page,d+'-corrected.png');
        for (const name of ['missing','stale','offline','empty','withdrawn']) {
          await change(name);
          const r=await verify(page,id+' '+name,reduced);
          check('suppression',!/\d+%|\d+ of \d+|percentage points/.test(r.content),id+' cleared '+name);
          await activate('.hold .cta');
          await page.locator('[aria-busy="true"]').waitFor({state:'detached'});
          check('recovery',(await page.locator('main').innerText()).includes(name==='withdrawn'?'50%':'55%'),
            id+' '+name+' recovery or new example');
        }
      }
    }
    await page.close();
  }
}
