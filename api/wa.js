'use strict';
const store = require('./_store');

const WA_NUMBER = process.env.WA_NUMBER || '966559141069';
const DEFAULT_TEXT =
  'السلام عليكم نسق، شفت أعمالكم على الموقع وأرغب في استشارة بخصوص الباركيه والديكور.';

function clean(v, max) {
  return String(v == null ? '' : v)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, max || 200);
}

module.exports = async (req, res) => {
  const q = req.query || {};
  const src = clean(q.src, 40) || 'site';
  const lead = clean(q.lead, 60);
  const text = (clean(q.t, 700) || DEFAULT_TEXT).slice(0, 700);

  const click = {
    id: store.newId('clk'),
    ts: new Date().toISOString(),
    src: src,
    lead: lead || null,
    ua: clean(req.headers['user-agent'], 160),
    ref: clean(req.headers.referer, 200),
  };

  // count the click before redirecting, but never let a slow store block the visitor
  try {
    await Promise.race([
      store.append('clicks', click),
      new Promise((r) => setTimeout(r, 3500)),
    ]);
  } catch (e) {
    // ignore: the visitor still goes to WhatsApp
  }

  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.writeHead(302, {
    Location: 'https://wa.me/' + WA_NUMBER + '?text=' + encodeURIComponent(text),
  });
  res.end();
};
