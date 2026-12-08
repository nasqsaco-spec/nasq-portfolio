'use strict';
const store = require('./_store');

const SERVICES = ['باركيه', 'موكيت', 'ورق جدران', 'ديكور'];
const WA_NUMBER = process.env.WA_NUMBER || '966559141069';

function bad(res, code, message, field) {
  return res.status(400).json({ ok: false, error: message, field: field || null });
}

function clean(v, max) {
  return String(v == null ? '' : v)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, max || 200);
}

function normalizePhone(raw) {
  let d = String(raw || '').replace(/[^\d+]/g, '');
  d = d.replace(/^\+/, '');
  if (d.indexOf('00966') === 0) d = d.slice(5);
  else if (d.indexOf('966') === 0) d = d.slice(3);
  if (/^0?5\d{8}$/.test(d)) {
    return '+966' + d.replace(/^0/, '');
  }
  if (/^\d{8,15}$/.test(d)) return '+' + d;
  return '';
}

function formatLocal(d) {
  try {
    return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
      timeZone: 'Asia/Riyadh',
      dateStyle: 'full',
      timeStyle: 'short',
    }).format(d);
  } catch (e) {
    return d.toISOString();
  }
}

async function notify(lead) {
  const key = process.env.WEB3FORMS_KEY;
  if (!key) return { sent: false, reason: 'WEB3FORMS_KEY missing' };
  const local = formatLocal(new Date(lead.ts));
  const summary =
    'طلب عرض سعر جديد من موقع نسق\n' +
    '--------------------------------\n' +
    'الاسم: ' + lead.name + '\n' +
    'الجوال: ' + lead.phone + '\n' +
    'الحي / المدينة: ' + lead.city + '\n' +
    'المساحة أو الحجم: ' + lead.area + '\n' +
    'نوع الخدمة: ' + lead.service + '\n' +
    'ملاحظة: ' + (lead.note || '—') + '\n' +
    '--------------------------------\n' +
    'التاريخ والوقت: ' + local + ' (' + lead.ts + ')\n' +
    'رقم الطلب: ' + lead.id + '\n' +
    'الصفحة: ' + lead.page;

  const payload = {
    access_key: key,
    subject: 'طلب عرض سعر جديد — ' + lead.name + ' — ' + lead.service,
    from_name: 'موقع نسق',
    botcheck: false,
    name: lead.name,
    phone: lead.phone,
    city: lead.city,
    area: lead.area,
    service: lead.service,
    note: lead.note || '—',
    submitted_at: local + ' / ' + lead.ts,
    request_id: lead.id,
    message: summary,
  };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const res = await fetch('https://api.web3forms.com/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    const text = await res.text();
    let body = {};
    try {
      body = JSON.parse(text);
    } catch (e) {
      body = { raw: text.slice(0, 200) };
    }
    return { sent: res.ok && body.success !== false, status: res.status, body: body };
  } catch (e) {
    return { sent: false, reason: String(e && e.message ? e.message : e) };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'method_not_allowed' });

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch (e) {
      body = {};
    }
  }
  if (!body || typeof body !== 'object') body = {};

  // honeypot: real visitors never fill this
  if (clean(body.company, 40)) return res.status(200).json({ ok: true, spam: true });

  const name = clean(body.name, 80);
  const city = clean(body.city, 80);
  const area = clean(body.area, 60);
  const service = clean(body.service, 40);
  const note = clean(body.note, 600);
  const phone = normalizePhone(body.phone);

  if (name.length < 2) return bad(res, 400, 'اكتب الاسم', 'name');
  if (!phone) return bad(res, 400, 'رقم الجوال غير صحيح', 'phone');
  if (city.length < 2) return bad(res, 400, 'اكتب الحي أو المدينة', 'city');
  if (area.length < 1) return bad(res, 400, 'اكتب المساحة أو الحجم', 'area');
  if (SERVICES.indexOf(service) === -1) return bad(res, 400, 'اختر نوع الخدمة', 'service');

  const now = new Date();
  const lead = {
    id: store.newId('lead'),
    ts: now.toISOString(),
    day: store.dayKey(now),
    name: name,
    phone: phone,
    city: city,
    area: area,
    service: service,
    note: note || '',
    page: clean(body.page, 120) || '/',
    src: clean(body.src, 40) || 'form',
    ua: clean(req.headers['user-agent'], 160),
    ref: clean(req.headers.referer, 200),
  };

  let stored = false;
  let storeError = '';
  try {
    await store.append('leads', lead);
    stored = true;
  } catch (e) {
    storeError = String(e && e.message ? e.message : e);
  }

  const mail = await notify(lead);

  const text =
    'السلام عليكم نسق، أنا ' + lead.name + '.\n' +
    'طلبت عرض سعر لـ' + lead.service + ' في ' + lead.city + '، المساحة: ' + lead.area + '.\n' +
    'رقمي للتواصل: ' + lead.phone + '.\n' +
    'أرجو إرسال العرض وتأكيد الموعد.';
  const wa = '/api/wa?src=form&lead=' + encodeURIComponent(lead.id) + '&t=' + encodeURIComponent(text);

  return res.status(200).json({
    ok: true,
    lead_id: lead.id,
    stored: stored,
    emailed: !!mail.sent,
    wa_url: wa,
    server_time: lead.ts,
    server_time_local: formatLocal(now),
    store_error: storeError || undefined,
  });
};
