import test from 'node:test';
import assert from 'node:assert/strict';
import { allowGeneratedTree, TREE_BUCKET_QUOTA, treeBucketKey } from '../src/engine/treeBudget';

test('le budget d’arbres est réparti par tuile et par nature', () => {
  const buckets = new Map<string, number>();
  for (let i = 0; i < TREE_BUCKET_QUOTA; i++) {
    assert.equal(allowGeneratedTree(buckets, 10 + i * 0.1, 10, 0), true);
  }
  assert.equal(allowGeneratedTree(buckets, 20, 10, 0), false);
  assert.equal(allowGeneratedTree(buckets, 20, 10, 1), true, 'une autre nature a son propre quota');
  assert.equal(allowGeneratedTree(buckets, 600, 10, 0), true, 'une autre tuile a son propre quota');
  assert.equal(treeBucketKey(10, 10, 0), '0:0:0');
});
