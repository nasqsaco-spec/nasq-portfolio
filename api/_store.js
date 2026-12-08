'use strict';
// Durable lead / click store backed by a private GitHub repository.
// One JSON array per day per kind: leads/YYYY-MM-DD.json, clicks/YYYY-MM-DD.json
// Writes are read-modify-write with the file's sha and retry on conflicts;
// volume is low, so this stays simple and needs no database.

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
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d || new Date());
}

function stamp(d) {
  const dt = d || new Date();
  return {
    iso: dt.toISOString(),
    riyadh: new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
      timeZone: TZ,
      dateStyle: 'full',
      timeStyle: 'short',
    }).format(dt),
  };
}

function newId(prefix) {
  const rnd = Math.random().toString(36).slice(2, 8);
  return (prefix || 'x') + '_' + Date.now().toString(36) + rnd;
}

// returns { arr, sha } — sha is null when the file does not exist yet
async function getFile(path) {
  const { repo, branch } = cfg();
  const url = GH + '/repos/' + repo + '/contents/' + path + '?ref=' + encodeURIComponent(branch);
  const res = await fetch(url, { headers: ghHeaders() });
  if (res.status === 404) return { arr: [], sha: null };
  if (!res.ok) throw new Error('store read failed ' + res.status);
  const j = await res.json();
  let arr = [];
  try {
    arr = JSON.parse(Buffer.from(j.content || '', 'base64').toString('utf8'));
  } catch (e) {
    arr = [];
  }
  return { arr: Array.isArray(arr) ? arr : [], sha: j.sha || null };
}

async function putFile(path, arr, message, sha) {
  const { repo, branch } = cfg();
  const body = {
    message: message,
    branch: branch,
    content: Buffer.from(JSON.stringify(arr, null, 1), 'utf8').toString('base64'),
  };
  if (sha) body.sha = sha;
  const res = await fetch(GH + '/repos/' + repo + '/contents/' + path, {
    method: 'PUT',
    headers: ghHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  });
  if (res.status === 409 || res.status === 422) return false; // sha race: re-read and retry
  if (!res.ok) {
    const t = await res.text();
    throw new Error('store write failed ' + res.status + ' ' + t.slice(0, 160));
  }
  return true;
}

async function append(dir, record) {
  const path = dir + '/' + dayKey() + '.json';
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await getFile(path);
    current.arr.push(record);
    const ok = await putFile(path, current.arr, 'log ' + dir + ' ' + record.id, current.sha);
    if (ok) return true;
    await new Promise(function (r) { setTimeout(r, 200 * (attempt + 1)); });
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
    .filter(function (f) {
      return f.type === 'blob' && f.path.indexOf(dir + '/') === 0 && /\.json$/.test(f.path);
    })
    .map(function (f) { return f.path; })
    .sort()
    .reverse()
    .slice(0, 120);

  const out = [];
  const chunk = 8;
  for (let i = 0; i < files.length; i += chunk) {
    const results = await Promise.all(
      files.slice(i, i + chunk).map(async function (p) {
        try {
          const got = await getFile(p);
          return got.arr;
        } catch (e) {
          return [];
        }
      })
    );
    results.forEach(function (r) { out.push.apply(out, r); });
  }
  out.sort(function (a, b) { return String(b.ts || '').localeCompare(String(a.ts || '')); });
  return out;
}

module.exports = { append, readAll, dayKey, stamp, newId, cfg, TZ };
