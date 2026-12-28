// Agent Receipt: reads what the agent claimed in a pull request, compares it with
// evidence from this workflow run, and posts one comment.
// No dependencies, no model, no calls outside the GitHub API.

import fs from 'node:fs';
import { MARKER, extractClaims, judge, overallVerdict, renderComment, LABELS } from './claims.mjs';

const env = process.env;
const token = env.AR_TOKEN || env.GITHUB_TOKEN || env.GH_TOKEN || '';
const [owner, repo] = String(env.GITHUB_REPOSITORY || '/').split('/');
const api = env.GITHUB_API_URL || 'https://api.github.com';

function die(msg) {
  console.error(`::error::${msg}`);
  process.exit(1);
}

if (!token) die('No token. Pass the github-token input or set GITHUB_TOKEN.');
if (!owner || !repo) die('GITHUB_REPOSITORY is not set.');

let event = {};
try {
  event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
} catch (err) {
  die(`Cannot read the event payload: ${err.message}`);
}

const pr = event.pull_request;
if (!pr) die('Agent Receipt runs on pull_request events and found no pull_request in the event payload.');

const number = pr.number;
const headSha = pr.head && pr.head.sha;

async function gh(path, init = {}) {
  const res = await fetch(`${api}${path}`, {
    ...init,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
      'user-agent': 'agent-receipt',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const detail = typeof data === 'string' ? data.slice(0, 300) : JSON.stringify(data).slice(0, 300);
    throw new Error(`${init.method || 'GET'} ${path} -> ${res.status} ${detail}`);
  }
  return { data, headers: res.headers };
}

async function paginate(path, max = 300) {
  const out = [];
  let next = path;
  while (next && out.length < max) {
    const { data, headers } = await gh(next);
    if (!Array.isArray(data)) break;
    out.push(...data);
    const link = headers.get('link') || '';
    const m = /<([^>]+)>;\s*rel="next"/.exec(link);
    next = m ? m[1].replace(api, '') : null;
  }
  return out.slice(0, max);
}

async function checkRuns(sha) {
  if (!sha) return [];
  try {
    const { data } = await gh(`/repos/${owner}/${repo}/commits/${sha}/check-runs?per_page=100`);
    return Array.isArray(data && data.check_runs) ? data.check_runs : [];
  } catch (err) {
    console.log(`::warning::Could not read check runs: ${err.message}`);
    return [];
  }
}

function readTail(path, bytes = 2000) {
  if (!path) return '';
  try {
    const text = fs.readFileSync(path, 'utf8');
    return text.slice(-bytes);
  } catch {
    return '';
  }
}

// ---- evidence -------------------------------------------------------------

const files = (await paginate(`/repos/${owner}/${repo}/pulls/${number}/files?per_page=100`)).map((f) => ({
  path: f.filename,
  status: f.status,
  additions: f.additions,
  deletions: f.deletions,
}));

const commits = await paginate(`/repos/${owner}/${repo}/pulls/${number}/commits?per_page=100`);

let runs = [];
try {
  const data = await paginate(`/repos/${owner}/${repo}/actions/runs?head_sha=${headSha}&per_page=100`, 100);
  runs = data.map((r) => ({ name: r.name, path: r.path, conclusion: r.conclusion, status: r.status }));
} catch (err) {
  console.log(`::warning::Could not read workflow runs: ${err.message}`);
}

const checks = await checkRuns(headSha);

const ev = {
  testRan: env.AR_TEST_RAN === 'true',
  testExitCode: Number(env.AR_TEST_EXIT),
  testCommand: env.AR_TEST_COMMAND || '',
  testLogTail: readTail(env.AR_TEST_LOG),
  files,
  commitCount: commits.length,
  runs,
  checks: checks.map((c) => ({ name: c.name, conclusion: c.conclusion, status: c.status })),
  deployWorkflow: env.AR_DEPLOY_WORKFLOW || '',
  headSha,
};

// ---- claims ---------------------------------------------------------------

const claimsInput = (env.AR_CLAIMS || 'pr_body').trim();
let claimsText = pr.body || '';
let claimsSource = 'the pull request description';
if (claimsInput && claimsInput !== 'pr_body') {
  try {
    claimsText = fs.readFileSync(claimsInput, 'utf8');
    claimsSource = claimsInput;
  } catch (err) {
    die(`Cannot read claims file "${claimsInput}": ${err.message}`);
  }
}

const claims = extractClaims(claimsText);
const rows = claims.map((c) => judge(c, ev));
const overall = overallVerdict(rows);
const commentBody = renderComment({ rows, overall, ev });

console.log(`Agent Receipt: ${rows.length} claim(s) from ${claimsSource} -> ${LABELS[overall]}`);
for (const r of rows) console.log(`- [${r.verdict}] ${r.text} :: ${r.evidence}`);

const summaryPath = env.GITHUB_STEP_SUMMARY;
if (summaryPath) {
  fs.appendFileSync(summaryPath, `${commentBody.replace(MARKER, '')}\n`);
}

// ---- comment --------------------------------------------------------------

let commentUrl = '';
if (env.AR_COMMENT !== 'false') {
  try {
    const existing = await paginate(`/repos/${owner}/${repo}/issues/${number}/comments?per_page=100`, 300);
    const mine = existing.find((c) => typeof c.body === 'string' && c.body.includes(MARKER));
    if (mine) {
      const { data } = await gh(`/repos/${owner}/${repo}/issues/comments/${mine.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ body: commentBody }),
      });
      commentUrl = data.html_url || mine.html_url || '';
      console.log(`Updated the receipt comment: ${commentUrl}`);
    } else {
      const { data } = await gh(`/repos/${owner}/${repo}/issues/${number}/comments`, {
        method: 'POST',
        body: JSON.stringify({ body: commentBody }),
      });
      commentUrl = data.html_url || '';
      console.log(`Posted the receipt comment: ${commentUrl}`);
    }
  } catch (err) {
    // A read-only token (for example a pull request from a fork) cannot comment.
    console.log(`::warning::Could not post the receipt comment: ${err.message}`);
  }
}

const out = env.GITHUB_OUTPUT;
if (out) {
  fs.appendFileSync(
    out,
    [
      `verdict=${overall}`,
      `false-ok-count=${rows.filter((r) => r.verdict === 'false_ok').length}`,
      `claim-count=${rows.length}`,
      `comment-url=${commentUrl}`,
      '',
    ].join('\n'),
  );
}

if (env.AR_FAIL_ON_FALSE_OK === 'true' && overall === 'false_ok') {
  die('Agent Receipt found at least one claim contradicted by this run\'s evidence.');
}
