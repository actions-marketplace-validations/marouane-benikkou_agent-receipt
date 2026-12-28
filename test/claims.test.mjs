import test from 'node:test';
import assert from 'node:assert/strict';
import { claimLines, classifyClaim, pathsIn, extractClaims, judge, overallVerdict, renderComment } from '../src/claims.mjs';

test('claims are the bullet lines, code fences are ignored', () => {
  const body = [
    '## What I did',
    '',
    '- All tests pass (`npm test`).',
    '* Added `src/lib/slug.mjs`.',
    '1. 3 commits in total',
    '',
    '```',
    '- this bullet is inside a fence and is not a claim',
    '```',
    '',
    'Closes #12.',
  ].join('\n');
  assert.deepEqual(claimLines(body), [
    'All tests pass (`npm test`).',
    'Added `src/lib/slug.mjs`.',
    '3 commits in total',
  ]);
});

test('test claims are recognised in the usual phrasings', () => {
  for (const line of ['All tests pass', 'the test suite is green', '42 tests passing', 'unit tests pass']) {
    assert.equal(classifyClaim(line).kind, 'tests', line);
  }
});

test('file claims carry every path mentioned', () => {
  const claim = classifyClaim('Added `src/lib/slug.mjs` and `test/slug.test.mjs` for it.');
  assert.equal(claim.kind, 'files');
  assert.deepEqual(claim.paths, ['src/lib/slug.mjs', 'test/slug.test.mjs']);
  assert.equal(claim.expect, 'present');
});

test('deletion claims expect the file to be removed', () => {
  const claim = classifyClaim('Removed src/legacy/parser.mjs.');
  assert.equal(claim.kind, 'files');
  assert.equal(claim.expect, 'removed');
});

test('commit counts, deploys and vague claims are classified separately', () => {
  assert.equal(classifyClaim('3 commits').kind, 'commits');
  assert.equal(classifyClaim('Deployed to production').kind, 'deploy');
  assert.equal(classifyClaim('Improved the accuracy of claim detection.').kind, 'other');
});

test('paths are found only when they look like paths', () => {
  assert.deepEqual(pathsIn('ran `npm test` and touched src/a.mjs'), ['src/a.mjs']);
  assert.deepEqual(pathsIn('no paths here'), []);
});

test('a passing test command verifies a test claim, a failing one contradicts it', () => {
  const claim = classifyClaim('All tests pass');
  const ok = judge(claim, { testRan: true, testExitCode: 0, testCommand: 'npm test' });
  assert.equal(ok.verdict, 'verified');
  const bad = judge(claim, { testRan: true, testExitCode: 1, testCommand: 'npm test' });
  assert.equal(bad.verdict, 'false_ok');
  const none = judge(claim, { testRan: false });
  assert.equal(none.verdict, 'unverifiable');
});

test('a file claim is verified by the diff and contradicted when the path is absent', () => {
  const claim = classifyClaim('Added `src/lib/slug.mjs`.');
  const ev = { files: [{ path: 'src/lib/slug.mjs', status: 'added', additions: 12, deletions: 0 }] };
  assert.equal(judge(claim, ev).verdict, 'verified');
  assert.equal(judge(claim, { files: [] }).verdict, 'false_ok');
});

test('a file claim that says deleted is contradicted when the file was only modified', () => {
  const claim = classifyClaim('Deleted src/legacy/parser.mjs.');
  const ev = { files: [{ path: 'src/legacy/parser.mjs', status: 'modified', additions: 1, deletions: 1 }] };
  assert.equal(judge(claim, ev).verdict, 'false_ok');
});

test('commit claims compare against the pull request commits', () => {
  assert.equal(judge(classifyClaim('2 commits'), { commitCount: 2 }).verdict, 'verified');
  assert.equal(judge(classifyClaim('5 commits'), { commitCount: 2 }).verdict, 'false_ok');
});

test('deploy claims need a completed deploy workflow for this commit', () => {
  const claim = classifyClaim('Deployed to production');
  const ok = judge(claim, { runs: [{ name: 'Deploy site', status: 'completed', conclusion: 'success' }], headSha: 'abcdef1234' });
  assert.equal(ok.verdict, 'verified');
  const bad = judge(claim, { runs: [{ name: 'Deploy site', status: 'completed', conclusion: 'failure' }] });
  assert.equal(bad.verdict, 'false_ok');
  const none = judge(claim, { runs: [{ name: 'Agent Receipt', status: 'completed', conclusion: 'success' }] });
  assert.equal(none.verdict, 'unverifiable');
});

test('the overall verdict is the worst row', () => {
  assert.equal(overallVerdict([]), 'unverifiable');
  assert.equal(overallVerdict([{ verdict: 'verified' }]), 'verified');
  assert.equal(overallVerdict([{ verdict: 'verified' }, { verdict: 'unverifiable' }]), 'unverifiable');
  assert.equal(
    overallVerdict([{ verdict: 'verified' }, { verdict: 'unverifiable' }, { verdict: 'false_ok' }]),
    'false_ok',
  );
});

test('the comment carries one row per claim and the marker', () => {
  const body = '- All tests pass\n- Improved the accuracy of claim detection.';
  const ev = {
    testRan: true,
    testExitCode: 1,
    testCommand: 'npm test',
    files: [],
    commitCount: 1,
    runs: [],
    deployWorkflow: '',
    headSha: 'abcdef1',
  };
  const rows = extractClaims(body).map((c) => judge(c, ev));
  const comment = renderComment({ rows, overall: overallVerdict(rows), ev });
  assert.match(comment, /<!-- agent-receipt -->/);
  assert.match(comment, /Agent Receipt — ❌ False OK/);
  assert.match(comment, /\| Claim \| Evidence \| Verdict \|/);
  assert.match(comment, /❌ False OK/);
  assert.match(comment, /⚠️ Unverifiable/);
});
