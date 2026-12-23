// Checkpoints. Only the current, authorised projection is rendered.
const $ = (selector) => document.querySelector(selector);
const root = $('#page');
const dialog = $('#drawer');
const { selections, day, id } = config;
const days = [7, 14, 30];
const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const date = (d) => dateFormat.format(new Date(d));
const dates = (r) => `${date(r.from)} to ${date(r.thru)}`;
const hold = (reason) => ({ sample: reason, report: { status: 'withheld', reason } });
let book = 'uk-cfo',
  checkpoint = 2,
  view = hold('loading');
const current = () => view.report;
const isCorrection = () => Boolean(view.previous);
const availability = (key) => (view.unavailable?.includes(key) ? 'Unavailable' : '');
const label = (key) => {
  const [country, role, model] = selections[key];
  return `${country} ${model} ${role}`;
};
const icon = (path, variant = '') =>
  `<svg class="ico ${variant}" viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
const down = icon('M6 9l6 6 6-6');
const right = icon('M4 12h16m-7-7 7 7-7 7');
const bookIcon = icon('M12 6c-3-2-6-2-10-1v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1Zm0 0v14');
const ruleLink = (text = 'How we compare') =>
  `<button class="link proof" data-open="proof" aria-haspopup="dialog">${bookIcon} ${text}</button>`;
const scope = () =>
  view.unavailable
    ? `<button class="pick" data-open="books" aria-haspopup="dialog" aria-label="${label(book)}. Change comparison"><span>${label(book)}</span> ${down}</button>`
    : `<span class="selection">${label(book)}</span>`;
const scopeNote = () => `<span class="decision-scope">Simulated · ${label(book)}</span>`;
const pc = (side, i) => Math.round((100 * side.counts[i]) / side.denominator);
const rate = (side, i) => pc(side, i) + '%';
const count = (side, i) => `${side.counts[i]} of ${side.denominator}`;
const difference = (r, i) => pc(r.own, i) - pc(r.peers, i);
const signed = (n) => (n === 0 ? '0' : (n < 0 ? '−' : '+') + Math.abs(n));
const relative = (n) =>
  n === 0 ? 'Level with peers' : Math.abs(n) + ' percentage points ' + (n < 0 ? 'below' : 'above') + ' peers';
const edition = () =>
  current().status === 'ready' ? `<span class="edition">Through ${date(current().asOf)}</span>` : '';
const next = (i) => {
  if (book === 'us-cto')
    return i === 0
      ? 'Compare the time to the first shortlist before changing the process.'
      : 'Check the brief mix and cancellations before treating similar rates as similar processes.';
  if (book === 'us-cfo')
    return i === 0
      ? 'Check which briefs had a shortlist ready at opening.'
      : 'Look at repeat clients and pre-agreed shortlists before attributing the lead to your team.';
  if (i === 0) return 'Check day 14 to see whether the rates stayed level.';
  return 'For searches still open after week one, compare first shortlist dates with client approval dates.';
};
function finding(r) {
  const at = (i) => (difference(r, i) === 0 ? 'Level' : difference(r, i) < 0 ? 'Behind' : 'Ahead');
  if (days.every((_, i) => difference(r, i) === 0)) return 'Level at all three checkpoints.';
  return `${at(0)} on day 7. ${at(1)} on day 14.`;
}
const revised = () =>
  isCorrection()
    ? `<button data-open="revision" aria-haspopup="dialog" class="link correction">Four dates corrected ${right}</button>`
    : '';
const summary = (r, i) =>
  `By day ${days[i]}, you filled ${rate(r.own, i)} of ${label(book)} searches, ${count(r.own, i)}. Peers filled ${rate(r.peers, i)}, ${count(r.peers, i)}. ${relative(difference(r, i))}.`;
// Some readers flatten the dialog on entry, stripping table boundaries.
// Keep units between the row day and its first rate, even in that reading.
function table(r) {
  const headers = ['By day', 'Your firm', 'Peers']
    .map((text) => `<th scope="col">${text}<span class="sr">,</span></th>`)
    .join('');
  const cell = (side, i) =>
    `<td><b>${rate(side, i)}</b><span class="sr">&nbsp;</span><small>${count(side, i)}</small></td>`;
  const rows = days.map(
    (day, i) => `
    <tr${i === checkpoint ? ' aria-current="true"' : ''}>
      <th scope="row">${day}<span class="sr">&nbsp;days.</span></th>
      ${cell(r.own, i)}${cell(r.peers, i)}
      <td>${signed(difference(r, i))}<span> pp</span></td>
    </tr>`
  );
  return `<div class="counts-table"><table>
    <caption>Acceptance by checkpoint<span class="sr">.</span></caption>
    <thead><tr>${headers}<th scope="col">Gap<span class="sr">&nbsp;in percentage points.</span></th></tr></thead>
    <tbody>${rows.join('')}</tbody>
  </table><p class="note">pp means percentage points. Each row includes earlier fills.</p></div>`;
}
function evidence(r) {
  return `${table(r)}
    <h3>Which searches count?</h3>
    <p>We use ${label(book)} searches opened from ${dates(r)}. By ${date(r.asOf)}, each had at least 30 days of follow-up. We count a fill when the client accepts a placement. The opening date is day zero.</p>
    <p>Each search counts once, however many candidates apply. It stays in the total even if cancelled, still open or filled later.</p>
    <h3>Who are the peers?</h3>
    <p>The pool combines searches from ${r.firms} independent groups with the same role, country and type of appointment. It excludes your firm and its affiliates. Each search counts equally, so larger groups carry more weight. The pooled rate cannot tell you the typical firm’s result or your rank.</p>
    <h3>What could explain a difference?</h3>
    <p>The three checkpoints cannot show exactly when a gap opened or what caused it. Check the mix of clients, the difficulty of the briefs and any cancellations before changing your process.</p>
    <h3>What can be shown?</h3>
    <p>The exercise checks permissions, missing dates and duplicates. It needs at least ten searches from your firm. The peer pool and each period between checkpoints must each have at least ten searches from three or more independent groups. No group can supply more than half. We also check searches unfilled at day 30.</p>
    <p>These are example rules. A real benchmark would need separate data rights and legal review.</p>
    <p class="note">Simulated on ${date(day)}. The public Fractional Working Index uses separate evidence.</p>`;
}
// Size changing copy against all three approved labels in the current
// book. CSS can measure them at the user's font size without creating
// hidden controls, extra spoken results or resize listeners.
function stable(i, text) {
  const actual = text(i);
  const others = [...new Set(days.map((_, j) => text(j)))].filter((value) => value !== actual);
  const reserve = others
    .map((value) => `<span aria-hidden="true" data-size="${value.replaceAll('"', '&quot;')}"></span>`)
    .join('');
  return `<span class="steady"><span>${actual}</span>${reserve}</span>`;
}
function inspection(r, i) {
  return `${stable(i, (j) => 'Day ' + days[j])}<span class="side-key own">${stable(i, (j) => 'You ' + count(r.own, j))}</span><span class="side-key peer">${stable(i, (j) => 'Peers ' + count(r.peers, j))}</span>`;
}
function detail(r, i) {
  return `<div class="cp-head"><span class="eyebrow">${stable(i, (j) => 'By day ' + days[j])}</span>${revised()}</div>
 <h2>${stable(i, (j) => relative(difference(r, j)) + '.')}</h2>
 <div class="cp-pair">${[r.own, r.peers].map((side, j) => `<div><span class="side-key ${j ? 'peer' : 'own'}">${j ? 'Peers' : 'Your firm'}</span><strong>${rate(side, i)}</strong><small>${count(side, i)} <span>searches</span></small></div>`).join('')}</div>
 <p class="checkpoint-next">${scopeNote()}${stable(i, next)}</p>${ruleLink('Check the numbers')}`;
}
function checkpoints(r) {
  const ok = r.status === 'ready';
  return `<main id="comparison" tabindex="-1" class="checkpoint">
    <div class="chapter"><span class="eyebrow">Fill speed</span>${edition()}</div>
    <h1>${ok ? finding(r) : label(book)}</h1>
    ${view.full && ok ? `<p class="limit">This example has reached its limit. ${freshLink()}</p>` : ''}
    ${
      ok
        ? `<p class="intro"><span class="screen">Choose a day to see how many searches had reached client acceptance.</span><span class="paper" hidden>The rate is the share of searches with a client acceptance by that day. Each search counts equally.</span></p>
    <div class="spread">
    <section class="plot" aria-label="Compare fill rates">
      <div class="key">
        <span class="side-key own">Your firm</span><span class="side-key peer">${r.firms} peer groups</span>
        <span class="plot-scope">Simulated <span aria-hidden="true">·</span> <b>${label(book)}</b></span>
      </div>
      <div class="axis" aria-hidden="true"><span>By day</span><div>${[0, 25, 50, 75, 100].map((n) => `<span style="left:${n}%">${n}%</span>`).join('')}</div><span>Gap</span></div>
      <div class="checks" role="radiogroup" aria-label="Select an acceptance checkpoint">${days
        .map((day, i) => {
          const x = pc(r.own, i),
            y = pc(r.peers, i),
            n = x - y;
          return `<button type="button" role="radio" data-checkpoint="${i}" data-equal="${n === 0}" aria-checked="${i === checkpoint}" aria-controls="closeup" tabindex="${i === checkpoint ? 0 : -1}" aria-label="${summary(r, i)}">
          <span class="cp-day">${day}</span>
          <span class="scale" aria-hidden="true">${[0, 25, 50, 75, 100].map((v) => `<span class="tick" style="left:${v}%"></span>`).join('')}
           <span class="range" style="left:${Math.min(x, y)}%;width:${Math.abs(n)}%"></span>
           <span class="dot firm" style="left:${x}%"><span>${x}%</span></span>
           <span class="dot peer" style="left:${y}%"><span>${y}%</span></span>
          </span>
          <span class="cp-gap">${n === 0 ? 'Level' : signed(n) + ' pp'}</span></button>`;
        })
        .join('')}</div>
      <div class="inline-counts" id="inline-counts">${inspection(r, checkpoint)}</div>
      <div class="plot-help"><span>Each row includes earlier fills.</span><span>pp means percentage points.</span></div>
    </section>
    <section id="closeup" aria-label="Selected checkpoint">${detail(r, checkpoint)}</section>
    </div>
    <p class="foot-date">Searches opened ${dates(r)}. Open and cancelled searches stay in the comparison.</p>`
        : blocked(r)
    }
  </main>`;
}

const holds = {
  privacy: [
    'Comparison withheld.',
    'This group does not meet the disclosure rules. Choose another role or country to compare.',
  ],
  gap: ['A day is missing.', 'One date is missing from the feed. Try again with the complete period.'],
  stale: [
    'The feed is out of date.',
    'The feed stops before the end of the comparison period. Try again with the complete submission.',
  ],
  empty: [
    'No searches received.',
    'An empty submission cannot tell us how often a client accepted a placement. Try again with the complete submission.',
  ],
  unavailable: [
    'Couldn’t load the comparison.',
    'The example simulates a failed connection. Your selection is still here. Try again to restore the last complete comparison.',
  ],
  pending: ['One check is unfinished.', 'Complete the interrupted check before viewing any figures.'],
  review: [
    'The records have changed.',
    'The submission no longer matches the checked version. Try again with the most recent verified records.',
  ],
  loading: ['Checking the books…', 'We’re checking dates and permissions before showing a result.'],
  permission: ['Permission withdrawn.', 'This example has ended. It cannot be reopened.'],
  ended: [
    'This example has closed.',
    'The local service has restarted or another example has opened. Load the current example to check its status.',
  ],
  connection: [
    'The local service is unavailable.',
    'The figures are hidden until the service confirms the current comparison. Check that it is running and try again.',
  ],
  conflict: [
    'The example has changed.',
    'Your last action was not applied. Check the latest version before trying it again.',
  ],
  uncertain: [
    'We couldn’t confirm the change.',
    'Your selection is still here. Check the latest version before making another change.',
  ],
  revoking: [
    'Withdrawal is unconfirmed.',
    'The figures will stay hidden here. Check the local service and try withdrawing again.',
  ],
};

function actionLink(text, action, css = 'cta') {
  return `<button class="${css}" data-case="${action}">${text} ${right}</button>`;
}
const freshLink = () => actionLink('Start a new example', 'fresh', 'link');
function blocked(r) {
  const [title, body] = holds[r.reason];
  let button = actionLink('Try again', 'retry');
  if (r.reason === 'privacy')
    button = `<button class="cta" data-open="books" aria-haspopup="dialog">Choose another comparison ${right}</button>`;
  if (r.reason === 'permission' || (view.full && r.reason !== 'privacy'))
    button = actionLink('Start a new example', 'fresh');
  if (r.reason === 'pending') button = actionLink('Complete the check', 'retry');
  if (r.reason === 'connection') button = actionLink('Try again', 'read');
  if (r.reason === 'revoking') button = actionLink('Try withdrawing again', 'withdrawn');
  if (r.reason === 'ended') button = actionLink('Open the current example', 'reload');
  if (['uncertain', 'conflict'].includes(r.reason)) button = actionLink('Check the latest version', 'read');
  if (r.reason === 'loading') button = '';
  const limit = view.full ? ' This example has reached its limit. Start a new one to run more checks.' : '';
  return `<section class="hold" aria-busy="${r.reason === 'loading'}"><h2>${title}</h2><p>${body}${limit}</p>${button}</section>`;
}

function option(text, value, active, attr, description = '') {
  const mark = active ? icon('m5 12 5 5L20 7') : right;
  return `<button class="option" data-${attr}="${value}" ${active ? 'aria-current="true"' : ''}><span>${text}${description ? `<small>${description}</small>` : ''}</span>${mark}</button>`;
}

function trySample() {
  const options = [
    ['corrected', 'Correct four dates', 'Move four UK fractional CFO acceptances from after day 30 to day 14.'],
    ['missing', 'Missing day'],
    ['stale', 'Stale feed'],
    ['empty', 'Empty submission'],
    ['offline', 'Connection failure'],
  ];
  const note = id
    ? 'The local journal records the checks for this example. Changes affect all its tabs. This tab remembers your selection. If a withdrawal is interrupted, retry it here until you see confirmation.'
    : 'This offline file uses simulated figures only. It sends and saves nothing. Reloading starts a new example.';
  const ended = view.sample === 'withdrawn';
  const available =
    view.full || view.sample === 'pending' || ended ? [] : options.filter(([key]) => key !== view.sample);
  if (!ended) available.push(['withdrawn', 'Withdraw permission', 'End this example and hide the comparison.']);
  available.push([
    'fresh',
    'Start a new example',
    ended
      ? 'Open a separate UK fractional CFO example.'
      : 'End this example and start again with the original UK fractional CFO figures.',
  ]);
  return `<p>${note}</p>${view.full ? '<p>This example has reached its limit.</p>' : ''}
    <div class="options">${available.map(([value, text, hint]) => option(text, value, false, 'case', hint)).join('')}</div>`;
}

function correction(r) {
  const old = { own: view.previous, peers: r.peers };
  const changes = [1, 2]
    .map(
      (i) =>
        `<h3>Day ${days[i]}</h3><p>${count(old.own, i)} became ${count(r.own, i)}. The rate rose from ${rate(old.own, i)} to ${rate(r.own, i)}.</p>`
    )
    .join('');
  return `<p>On ${date(day)}, four of your ${label(book)} acceptances moved from after day 30 to day 14. The peer figures and the number of searches stayed the same.</p>
    ${changes}<p>The gap narrowed from ${Math.abs(difference(old, 2))} to ${Math.abs(difference(r, 2))} percentage points.</p>`;
}

// Honour a reduced visual viewport without fighting pinch zoom. The page
// is inert while the dialog is open. The close button stays in view.
function fitDialog() {
  if (!dialog.open) return;
  const viewport = window.visualViewport;
  const reduced = viewport && viewport.scale === 1 && viewport.height < innerHeight - 1;
  dialog.style.top = reduced ? viewport.offsetTop + 'px' : '';
  dialog.style.bottom = reduced ? Math.max(0, innerHeight - viewport.offsetTop - viewport.height) + 'px' : '';
  dialog.style.setProperty('--available', reduced ? Math.floor(viewport.height) + 'px' : '');
}
window.visualViewport?.addEventListener('resize', fitDialog);
window.visualViewport?.addEventListener('scroll', fitDialog);
window.addEventListener('resize', fitDialog);
if ('virtualKeyboard' in navigator) {
  $('meta[name="viewport"]').content += ', interactive-widget=resizes-content';
}

let launcher;
function openDialog(kind, button) {
  const r = current();
  let heading, content;
  if (kind === 'cases') {
    heading = view.sample === 'withdrawn' ? 'This example has ended' : 'Try a different case';
    content = trySample();
  }
  if (kind === 'books' && view.unavailable) {
    heading = 'Choose a comparison';
    content = `<div class="options">${Object.keys(selections)
      .map((key) => option(label(key), key, book === key, 'book', availability(key)))
      .join('')}</div>`;
  }
  if (kind === 'proof' && r.status === 'ready') {
    heading = label(book);
    content = evidence(r);
  }
  if (kind === 'revision' && isCorrection() && r.status === 'ready') {
    heading = 'Four dates corrected';
    content = correction(r);
  }
  if (!heading) return;
  launcher = button;
  $('#dialog-title').textContent = heading;
  $('#dialog-copy').innerHTML = content;
  // Use a reading context for tables and prose. Keep the two choosers
  // as interactive regions.
  const reading = kind === 'proof' || kind === 'revision';
  $('.dialog-scroll').setAttribute('role', reading ? 'document' : 'region');
  dialog.showModal();
  fitDialog();
  $('.dialog-scroll').scrollTop = 0;
  $('.close').focus();
}

function focusOn(element) {
  const target = element || $('#comparison');
  target.focus({ preventScroll: true });
  if (target.matches('#comparison, #comparison h1')) {
    // Show the desk and simulation notice whenever they fit. On a shallow
    // screen with enlarged type, reveal the heading and its focus ring.
    // If the heading itself cannot fit, start at its first line.
    const heading = target.querySelector('h1') || target;
    const { top, bottom } = heading.getBoundingClientRect();
    const move = Math.min(top - 8, bottom + 8 - innerHeight);
    window.scrollTo({ top: Math.max(0, Math.ceil(scrollY + move)), behavior: 'instant' });
    return;
  }
  const box = target.getBoundingClientRect();
  if (box.top < 0 || box.top > innerHeight - 44 || (element && box.bottom > innerHeight)) {
    target.scrollIntoView({ block: element ? 'nearest' : 'start' });
  }
}

function closeDialog(restore = true) {
  if (dialog.open) dialog.close();
  $('#dialog-copy').replaceChildren();
  $('#dialog-title').textContent = '';
  if (restore) focusOn(launcher?.isConnected ? launcher : undefined);
  launcher = null;
}

// Some readers suppress a live update when focus moves in the same
// interaction. Use the destination for that outcome and reserve the live
// region for changes which leave focus alone.
// A radio already includes its own figures and should speak them once.
function announce(target) {
  if (target?.matches('[role="radio"]')) return focusOn(target);
  const r = current();
  const notice =
    r.status === 'ready'
      ? 'Simulated. ' + (isCorrection() ? 'Four dates corrected. ' : '') + summary(r, checkpoint)
      : 'Simulated ' + label(book) + '. ' + holds[r.reason].join(' ');
  if (!target) {
    $('#status').textContent = notice;
    return;
  }
  if (target.id === 'comparison' && target.querySelector('.returning')) {
    // A new heading gives the reader a fresh name and description.
    target = target.querySelector('h1');
    target.tabIndex = -1;
  }
  const outcome = document.createElement('span');
  outcome.id = 'outcome';
  outcome.hidden = true;
  outcome.textContent = notice;
  target.append(outcome);
  target.setAttribute('aria-describedby', outcome.id);
  target.addEventListener(
    'blur',
    () => {
      target.removeAttribute('aria-describedby');
      outcome.remove();
    },
    { once: true }
  );
  focusOn(target);
}

// Removing a focused retry button before moving focus can cause a reader
// to silently adopt the next landmark. Keep only this held view's control
// attached until the browser has presented the replacement heading.
function replaceHold(main, button) {
  const old = button.closest('.hold');
  button.setAttribute('aria-disabled', 'true');
  if (view.sample === 'loading') {
    old.setAttribute('aria-busy', 'true');
    old.querySelector('h2').textContent = holds.loading[0];
    old.querySelector('p').textContent = holds.loading[1];
    return;
  }
  const template = document.createElement('template');
  template.innerHTML = checkpoints(current());
  button.tabIndex = -1;
  button.removeAttribute('data-case');
  old.className = 'sr returning';
  old.removeAttribute('aria-busy');
  for (const child of [...old.children]) if (child !== button) child.remove();
  for (const child of [...main.children]) if (child !== old) child.remove();
  main.prepend(...template.content.firstElementChild.children);
  requestAnimationFrame(() => requestAnimationFrame(() => old.remove()));
}

function display(result) {
  // Removing the page alone would leave the proof, correction or spoken
  // announcement visible. Erase all three before displaying a held state.
  if (dialog.open) closeDialog(false);
  view = result;
  $('#status').textContent = '';
  $('#demo').disabled = false;
  $('#demo').setAttribute('aria-disabled', String(Boolean(id && !view.version) || view.sample === 'loading'));
  $('#scope').innerHTML = scope();
  const main = $('#comparison');
  const button = main.querySelector('.hold [data-case]:focus');
  if (button) replaceHold(main, button);
  else main.outerHTML = checkpoints(current());
  document.title = `Pulse · ${label(book)} · Simulated data`;
}

function selectDay(i) {
  if (current().status !== 'ready') return;
  // The focused radio speaks its own value. Remove the previous live
  // announcement so the reading order cannot include a stale selection.
  $('#status').textContent = '';
  checkpoint = i;
  remember();
  const selected = $('[data-checkpoint="' + i + '"]');
  for (const el of root.querySelectorAll('[data-checkpoint]')) {
    el.tabIndex = el === selected ? 0 : -1;
    el.setAttribute('aria-checked', String(el === selected));
  }
  $('#closeup').innerHTML = detail(current(), i);
  $('#inline-counts').innerHTML = inspection(current(), i);
  focusOn(selected);
}
