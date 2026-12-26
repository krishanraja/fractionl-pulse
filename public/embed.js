/* Fractional Working Index embeddable badge.
 *
 * Usage (one line, no build step):
 *   <script src="https://pulse.fractionl.ai/embed.js" async></script>
 *   <div data-fwi-badge></div>            // or data-fwi-badge="card" for the larger card
 *
 * Renders the live FWI score + band, self-updating, with an attributed link back
 * to pulse.fractionl.ai. The link is rel="nofollow noopener" by design: the value
 * is the live data and the earned citation, not anchor-text. Dependency-free.
 */
(function () {
  var API = 'https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1/fwi-api/current';
  var SITE = 'https://pulse.fractionl.ai/?utm_source=fwi-badge&utm_medium=embed';

  // A level is a word and a shape, never a colour, as on the page itself.
  var BANDS = [
    { min: 75, label: 'Surging', shape: 'M6 0l6 5.5H0zM6 6l6 6H0z' },
    { min: 60, label: 'Growing', shape: 'M6 0l6 12H0z' },
    { min: 45, label: 'Stable', shape: 'M0 0h12v12H0z' },
    { min: 30, label: 'Cooling', shape: 'M0 0h12L6 12z' },
    { min: 0, label: 'Contracting', shape: 'M0 0h12L6 5.5zM0 6h12l-6 6z' },
  ];
  function band(score) { for (var i = 0; i < BANDS.length; i++) { if (score >= BANDS[i].min) return BANDS[i]; } return BANDS[BANDS.length - 1]; }

  function render(el, data) {
    var card = el.getAttribute('data-fwi-badge') === 'card';
    var score = data && data.score ? data.score.overall : null;
    // The index is a 0–100 gauge, so the badge shows a whole number to match the app.
    var shown = score != null ? Math.round(score) : null;
    var b = shown != null ? band(shown) : { label: 'FWI', shape: '' };
    // The host page's own face: a badge on someone else's site brings no font with it.
    var a = document.createElement('a');
    a.href = SITE; a.target = '_blank'; a.rel = 'nofollow noopener';
    a.style.cssText = 'display:inline-flex;align-items:center;gap:8px;text-decoration:none;font-family:inherit' +
      ';border:2px solid #0a1b3d;padding:' + (card ? '12px 16px' : '6px 10px') + ';background:#f8dedb;color:#0a1b3d;line-height:1.2';
    a.innerHTML =
      '<span style="font-weight:700;font-size:' + (card ? '28px' : '18px') + ';letter-spacing:-.03em">' + (shown != null ? shown : '--') + '</span>' +
      (b.shape ? '<svg width="10" height="10" viewBox="0 0 12 12" fill="#0a1b3d" aria-hidden="true"><path d="' + b.shape + '"/></svg>' : '') +
      '<span style="font-weight:700;font-size:' + (card ? '16px' : '14px') + '">' + b.label + '</span>' +
      (card ? '<span style="font-size:14px;margin-left:4px">Fractional Working Index</span>' : '') +
      '<span style="color:#37416b;font-size:14px;margin-left:6px">Pulse by Fractionl</span>';
    el.innerHTML = '';
    el.appendChild(a);
  }

  function init() {
    var nodes = document.querySelectorAll('[data-fwi-badge]');
    if (!nodes.length) return;
    fetch(API).then(function (r) { return r.json(); }).then(function (data) {
      nodes.forEach(function (el) { render(el, data); });
    }).catch(function () {
      nodes.forEach(function (el) { render(el, null); });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
