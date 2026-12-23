// A portable reload is a new example. Never restore an old scroll
// position over different figures. The service can also retain the role and
// checkpoint selection in this tab while its example is still open.
history.scrollRestoration = 'manual';
if (id && history.state?.example === id) {
  if (Object.hasOwn(selections, history.state.book)) book = history.state.book;
  if (days.includes(history.state.day)) checkpoint = days.indexOf(history.state.day);
}

function remember() {
  if (!id) return;
  try {
    const state = { example: id, book, day: days[checkpoint] };
    if (revoking) state.pendingWithdrawal = config.holdKey;
    history.replaceState(state, '');
  } catch {
    /* Selection history is optional. Never store results. */
  }
}

let busy = false;

function locateFocus() {
  if (dialog.open || root.contains(document.activeElement)) {
    const index = document.activeElement.dataset.checkpoint;
    if (index !== undefined) return '[data-checkpoint="' + index + '"]';
    if (document.activeElement.matches('[data-open="books"]')) return '[data-open="books"]';
    return 'main';
  }
  return null;
}

async function update(action, focus) {
  if (busy) return;
  if (action === 'reload') {
    location.reload();
    return;
  }
  // A local fresh start loads a new document. Keep the current desk
  // identified until that succeeds, including through a lost reply.
  if ((!id && action === 'fresh') || action === 'corrected') {
    book = 'uk-cfo';
    checkpoint = 2;
  }
  busy = true;
  display(hold('loading'));
  // Move focus once, onto the result. Short local checks used to announce
  // two main landmarks. A longer wait gets a separate progress message.
  const waitingFocus = document.activeElement;
  if (focus) window.scrollTo({ top: 0, behavior: 'instant' });
  const progress =
    id &&
    setTimeout(() => {
      if (view.sample === 'loading' && !document.hidden) $('#status').textContent = holds.loading[0];
    }, 500);
  try {
    const result = await readView(book, action);
    // A hidden tab must not retain figures. It must still record a terminal
    // or uncertain withdrawal, which intentionally disables automatic reads.
    if (id && document.hidden && (result.report.status === 'ready' || result.report.reason === 'privacy'))
      return;
    display(result);
    if (result.version) remember();
  } catch {
    display(hold('connection'));
  } finally {
    if (progress) clearTimeout(progress);
    busy = false;
  }
  // Respect a keyboard user who navigated away during the check.
  const restore = focus && [document.body, waitingFocus, $('#comparison')].includes(document.activeElement);
  announce(restore ? $(focus) || $('#comparison') : null);
}

document.addEventListener('click', (event) => {
  if (event.target.closest('.skip')) {
    event.preventDefault();
    focusOn();
    return;
  }
  const button = event.target.closest('button');
  if (!button || busy || button.getAttribute('aria-disabled') === 'true') return;
  const d = button.dataset;
  if (button.id === 'demo') return openDialog('cases', button);
  if (button.matches('.close')) return closeDialog();
  if (d.open) return openDialog(d.open, button);
  if (d.checkpoint !== undefined) return selectDay(Number(d.checkpoint));
  if (dialog.open) closeDialog();
  if (d.case) return update(d.case, 'main');
  if (d.book && book !== d.book) {
    book = d.book;
    update(null, '[data-open="books"]');
  }
});

// Firefox may leave a partially visible row in place when Tab enters the
// chart. Keep its day, both rates and the gap together for keyboard users.
document.addEventListener('focusin', ({ target }) => {
  if (target.matches('[data-checkpoint]:focus-visible')) {
    target.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }
});

document.addEventListener('keydown', (event) => {
  const el = event.target;
  if (
    el.matches('[data-checkpoint]') &&
    ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'].includes(event.key)
  ) {
    event.preventDefault();
    const offset = ['ArrowDown', 'ArrowRight'].includes(event.key) ? 1 : 2;
    selectDay(event.key === 'Home' ? 0 : event.key === 'End' ? 2 : (checkpoint + offset) % 3);
  }
  if (dialog.open && event.key === 'Tab') {
    const targets = [...dialog.querySelectorAll('button,[tabindex="0"]')];
    if (event.shiftKey && el === targets[0]) {
      event.preventDefault();
      targets.at(-1).focus();
    } else if (!event.shiftKey && el === targets.at(-1)) {
      event.preventDefault();
      targets[0].focus();
    }
  }
});
dialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  closeDialog();
});
dialog.addEventListener('click', (event) => {
  if (event.target === dialog) closeDialog();
});

update();
