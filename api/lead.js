'use strict';
const store = require('./_store');

const SERVICES = ['باركيه', 'موكيت', 'ورق جدران', 'ديكور'];
const WA_NUMBER = process.env.WA_NUMBER || '966559141069';

function bad(res, code, message, field) {
  return res.status(code).json({ ok: false, error: message, field: field || null });
}

function clean(v, max) {
  return String(v == null ? '' : v)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, max || 200);
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function normalizePhone(raw) {
  let d = String(raw || '').replace(/[^\d+]/g, '');
  d = d.replace(/^\+/, '');
  if (d.indexOf('00966') === 0) d = d.slice(5);
  else if (d.indexOf('966') === 0) d = d.slice(3);
  if (/^0?5\d{8}$/.test(d)) return '+966' + d.replace(/^0/, '');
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

function emailHtml(lead, local) {
  const row = function (label, value, extra) {
    return (
      '<tr>' +
      '<td style="padding:10px 0;border-bottom:1px solid #eeeeea;color:#777;font-size:13px;width:130px;vertical-align:top">' + label + '</td>' +
      '<td style="padding:10px 0;border-bottom:1px solid #eeeeea;color:#111;font-size:15px;font-weight:600">' + (extra || esc(value)) + '</td>' +
      '</tr>'
    );
  };
  const digits = String(lead.phone || '').replace(/[^\d]/g, '');
  return (
    '<div dir="rtl" style="margin:0;padding:24px;background:#f4f4f2;font-family:Tahoma,Arial,sans-serif">' +
    '<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e6e6e2;border-radius:14px;overflow:hidden">' +
    '<div style="background:#111111;padding:22px 24px">' +
    '<div style="color:#ffffff;font-size:22px;font-weight:bold;letter-spacing:.5px">نَسَق <span style="color:#FF6B34">NASQ</span></div>' +
    '<div style="color:#a7a6a2;font-size:13px;margin-top:6px">طلب عرض سعر جديد من الموقع</div>' +
    '</div>' +
    '<div style="padding:8px 24px 20px">' +
    '<table style="width:100%;border-collapse:collapse">' +
    row('الاسم', lead.name) +
    row('الجوال', lead.phone, '<a href="tel:' + esc(lead.phone) + '" style="color:#111;text-decoration:none;direction:ltr;display:inline-block">' + esc(lead.phone) + '</a>') +
    row('الحي / المدينة', lead.city) +
    row('المساحة أو الحجم', lead.area) +
    row('نوع الخدمة', lead.service) +
    row('ملاحظة', lead.note || '—') +
    row('وقت الإرسال', local, esc(local) + '<div style="color:#999;font-size:12px;font-weight:400;direction:ltr;text-align:right">' + esc(lead.ts) + '</div>') +
    '</table>' +
    '<div style="margin-top:20px">' +
    '<a href="https://wa.me/' + esc(digits) + '" style="display:inline-block;background:#25D366;color:#08331a;font-weight:bold;font-size:14px;padding:12px 20px;border-radius:999px;text-decoration:none">رد على العميل على واتساب</a>' +
    '</div>' +
    '</div>' +
    '<div style="background:#faf9f7;border-top:1px solid #eeeeea;padding:14px 24px;color:#8a8a86;font-size:12px;line-height:1.7">' +
    'رقم الطلب: ' + esc(lead.id) + '<br>الصفحة: ' + esc(lead.page) +
    '</div>' +
    '</div></div>'
  );
}

async function notify(lead) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { sent: false, reason: 'RESEND_API_KEY missing' };
  const to = process.env.LEAD_EMAIL || 'nasqsvc@gmail.com';
  const from = process.env.LEAD_FROM || 'NASQ <onboarding@resend.dev>';
  const local = formatLocal(new Date(lead.ts));
  const subject = 'طلب عرض سعر جديد — ' + lead.name + ' — ' + lead.service;
  const text =
    'طلب عرض سعر جديد من موقع نسق\n' +
    'الاسم: ' + lead.name + '\n' +
    'الجوال: ' + lead.phone + '\n' +
    'الحي / المدينة: ' + lead.city + '\n' +
    'المساحة: ' + lead.area + '\n' +
    'الخدمة: ' + lead.service + '\n' +
    'ملاحظة: ' + (lead.note || '—') + '\n' +
    'الوقت: ' + local + ' (' + lead.ts + ')\n' +
    'رقم الطلب: ' + lead.id + '\n';

  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, 9000);
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: from,
        to: [to],
        subject: subject,
        html: emailHtml(lead, local),
        text: text,
      }),
      signal: ctrl.signal,
    });
    const body = await res.json().catch(function () { return {}; });
    return { sent: res.ok, status: res.status, id: body && body.id ? body.id : null, error: body && body.message ? body.message : null };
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
    try { body = JSON.parse(body); } catch (e) { body = {}; }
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
    mail_error: mail.sent ? undefined : (mail.error || mail.reason || 'send failed'),
  });
};
