const { test } = require('node:test');
const assert = require('node:assert/strict');
const { matchesSearch, getPartNames } = require('../utils/projectSearch');

const table = {
  button: { 'SANWA-30mm': { name: 'SANWA 30mm' } },
  user: { lever: { name: 'Korean Lever' }, noir: { name: 'Noir 30mm' } },
};
const design = {
  name: 'Weekend build',
  owner: 'builder',
  panelDimensions: [300, 200],
  parts: [
    { type: 'user', partId: 'noir' },
    {
      type: 'custom',
      layout: {
        name: 'Stick assembly',
        parts: [
          { type: 'user', partId: 'lever' },
          { type: 'button', partId: 'SANWA-30mm' },
        ],
      },
    },
  ],
};

test('searches current custom names, nested layouts, and built-in IDs', () => {
  for (const query of [
    'Noir 30mm',
    'korean lever',
    '"Korean Lever"',
    'SANWA 30mm',
    'part:"Korean Lever"',
    'Noir owner:builder',
    'panelDimensions[0]:300',
    'owner:!other',
    'name:Weekend part:Noir',
  ]) {
    assert.equal(matchesSearch(design, query, table), true, query);
  }
  for (const query of [
    'Noir 24mm',
    'part:!Noir',
    'owner:!builder',
    'owner:other',
    'missing:value',
    '"Lever Korean"',
  ]) {
    assert.equal(matchesSearch(design, query, table), false, query);
  }
});

test('handles empty designs, repeated references, and recursive definitions', () => {
  assert.equal(matchesSearch({ name: 'Empty' }, '', {}), true);
  assert.equal(matchesSearch({ name: 'Empty' }, 'part:!lever', {}), true);
  const layout = { parts: [] };
  layout.parts.push({ type: 'custom', layout });
  assert.deepEqual(getPartNames(layout, {}), []);
  assert.equal(
    getPartNames(design, table).filter((name) => name === 'Korean Lever')
      .length,
    1
  );
});
