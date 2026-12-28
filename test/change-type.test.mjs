import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyClaim, judge, expectedChange } from '../src/claims.mjs';

const file = (status) => ({ files: [{ path: 'src/a.mjs', status, additions: 4, deletions: 1 }] });
const claim = (text) => classifyClaim(text);

test('the verb in the claim decides which change it asserts', () => {
  assert.equal(expectedChange('Added src/a.mjs.'), 'added');
  assert.equal(expectedChange('Created src/a.mjs.'), 'added');
  assert.equal(expectedChange('Deleted src/a.mjs.'), 'removed');
  assert.equal(expectedChange('Removed src/a.mjs.'), 'removed');
  assert.equal(expectedChange('Updated src/a.mjs.'), 'modified');
  assert.equal(expectedChange('Refactored src/a.mjs.'), 'modified');
  assert.equal(expectedChange('Touched src/a.mjs.'), 'present');
});

test('"added" is verified only by an added file', () => {
  assert.equal(judge(claim('Added `src/a.mjs`.'), file('added')).verdict, 'verified');
  assert.equal(judge(claim('Added `src/a.mjs`.'), file('modified')).verdict, 'false_ok');
  assert.equal(judge(claim('Added `src/a.mjs`.'), file('removed')).verdict, 'false_ok');
});

test('"removed" is verified only by a deleted file', () => {
  assert.equal(judge(claim('Removed `src/a.mjs`.'), file('removed')).verdict, 'verified');
  assert.equal(judge(claim('Removed `src/a.mjs`.'), file('modified')).verdict, 'false_ok');
  assert.equal(judge(claim('Removed `src/a.mjs`.'), file('added')).verdict, 'false_ok');
});

test('"updated" is verified by a modification or a new file, never by a deletion', () => {
  assert.equal(judge(claim('Updated `src/a.mjs`.'), file('modified')).verdict, 'verified');
  assert.equal(judge(claim('Updated `src/a.mjs`.'), file('added')).verdict, 'verified');
  assert.equal(judge(claim('Updated `src/a.mjs`.'), file('removed')).verdict, 'false_ok');
});

test('a bare path mention cannot be verified by a deletion', () => {
  assert.equal(judge(claim('See `src/a.mjs`.'), file('removed')).verdict, 'false_ok');
  assert.equal(judge(claim('See `src/a.mjs`.'), file('modified')).verdict, 'verified');
});

test('the evidence line names the real change', () => {
  assert.match(judge(claim('Added `src/a.mjs`.'), file('modified')).evidence, /was modified, the claim says added/);
  assert.match(judge(claim('Removed `src/a.mjs`.'), file('added')).evidence, /was added, the claim says deleted/);
});
