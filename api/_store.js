'use strict';
// Durable lead / click store backed by a private GitHub repository.
// One JSON array per day per kind: leads/YYYY-MM-DD.json, clicks/YYYY-MM-DD.json
// Writes are read-modify-write with retry on sha conflicts; volume is low.

const GH = 'https://api.github.com';
const TZ = 'Asia/Riyadh';

function cfg() {
  const repo = process.env.LEADS_REPO;
  const token = process.env.LEADS_GITHUB_TOKEN;
  const branch = process.env.LEADS_BRANCH || 'main';
  if (!repo || !token) throw new Error('lead store is not configured');
  return { repo, token, branch };
}

function ghHeaders(extra) {
  const { token } = cfg();
  return Object.assign(
    {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'nasq-leads',
    },
    extra || {}
  );
}

function dayKey(d) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d || new Date());
  // en-CA gives YYYY-MM-DD
  return parts;
}

function stamp(d) {
  const dt = d || new Date();
  return {
    iso: dt.toISOString(),
    riyadh: new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
      timeZone: TZ,
      dateStyle: 'full',
      timeStyle: 'short',
    }).format(dt) + ' (الرياض)',
  };
}

function newId(prefix) {
  const rnd = Math.random().toString(36).slice(2, 8);
  return (prefix || 'x') + '_' + Date.now().toString(36) + rnd;
}

async function getFile(path) {
  const { repo, branch } = cfg();
  const url =
    GH + '/repos/' + repo + '/contents/' + path + '?ref=' + encodeURIComponent(branch);
  const res = await fetch(url, { headers: ghHeaders({ Accept: 'application/vnd.github.raw' }) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('store read failed ' + res.status);
  const text = await res.text();
  let data = [];
  try {
    data = JSON.parse(text);
  } catch (e) {
    data = [];
  }
  return Array.isArray(data) ? data : [];
}

async function putFile(path, arr, message, exists) {
  const { repo, branch } = cfg();
  const body = {
    message: message,
    branch: branch,
    content: Buffer.from(JSON.stringify(arr, null, 1), 'utf8').toString('base64'),
  };
  const res = await fetch(GH + '/repos/' + repo + '/contents/' + path, {
    method: 'PUT',
    headers: ghHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  });
  if (res.status === 409 || res.status === 422) return false; // sha race, retry
  if (!res.ok) {
    const t = await res.text();
    throw new Error('store write failed ' + res.status + ' ' + t.slice(0, 160));
  }
  return true;
}

function existsAt(path) {
  const { repo, branch } = cfg();
  return fetch(
    GH + '/repos/' + repo + '/contents/' + path + '?ref=' + encodeURIComponent(branch),
    { headers: ghHeaders(), method: 'GET' }
  )
    .then((r) => r.ok)
    .catch(() => false);
}

async function append(dir, record) {
  const day = dayKey();
  const path = dir + '/' + day + '.json';
  for (let attempt = 0; attempt < 4; attempt++) {
    const current = (await getFile(path)) || [];
    current.push(record);
    const ok = await putFile(path, current, 'log ' + dir + ' ' + record.id, current.length > 1);
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 180 * (attempt + 1)));
  }
  throw new Error('store append gave up after retries');
}

async function readAll(dir) {
  const { repo, branch } = cfg();
  const res = await fetch(
    GH + '/repos/' + repo + '/git/trees/' + encodeURIComponent(branch) + '?recursive=1',
    { headers: ghHeaders() }
  );
  if (!res.ok) throw new Error('store list failed ' + res.status);
  const tree = await res.json();
  const files = (tree.tree || [])
    .filter((f) => f.type === 'blob' && f.path.indexOf(dir + '/') === 0 && /\.json$/.test(f.path))
    .map((f) => f.path)
    .sort()
    .reverse()
    .slice(0, 90);

  const out = [];
  const chunk = 8;
  for (let i = 0; i < files.length; i += chunk) {
    const batch = files.slice(i, i + chunk);
    const results = await Promise.all(
      batch.map(async (p) => {
        try {
          const url =
            GH + '/repos/' + repo + '/contents/' + p + '?ref=' + encodeURIComponent(branch);
          const r = await fetch(url, {
            headers: ghHeaders({ Accept: 'application/vnd.github.raw' }),
          });
          if (!r.ok) return [];
          const j = JSON.parse(await r.text());
          return Array.isArray(j) ? j : [];
        } catch (e) {
          return [];
        }
      })
    );
    results.forEach((r) => out.push.apply(out, r));
  }
  out.sort((a, b) => String(b.ts || '').localeCompare(String(a.ts || '')));
  return out;
}

module.exports = { append, readAll, dayKey, stamp, newId, cfg, TZ };
