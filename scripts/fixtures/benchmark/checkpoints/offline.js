// Static projections only. This demonstration has no network or storage
// adapter. Every reload or explicit fresh start creates a separate example.
let sample = 'current';
let corrected = false;

function readView(key, action) {
  if (action === 'fresh') {
    sample = 'current';
    corrected = false;
  } else if (sample !== 'withdrawn' && action) {
    if (action === 'corrected') corrected = true;
    sample = action === 'retry' ? (corrected ? 'corrected' : 'current') : action;
  }
  return { sample, ...config.screens[sample][key] };
}
