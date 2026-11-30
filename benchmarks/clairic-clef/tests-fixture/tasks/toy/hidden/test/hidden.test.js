const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sum } = require('../src/sum.js');

test('sums every element, first included', () => {
  assert.equal(sum([1, 2, 3]), 6);
  assert.equal(sum([5]), 5);
});
