const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const PanelDesign = require('../models/componentModel');
const PartModel = require('../models/partModel');
const { listDesigns } = require('../utils/listDesigns');

test('library endpoints validate, filter, paginate, and preserve legacy responses', async (t) => {
  const designs = Array.from({ length: 25 }, (_, i) => ({
    _id: String(i),
    name: `Design ${i}`,
    owner: 'builder',
    panelDimensions: [300, 200],
    parts: [{ type: 'user', partId: 'noir' }],
  }));
  let lastPipeline;
  let lastFilter;
  let fail = false;
  t.mock.method(PanelDesign, 'find', (filter) => {
    lastFilter = filter;
    const promise = Promise.resolve(designs);
    promise.select = () => ({ lean: () => promise });
    return promise;
  });
  t.mock.method(PartModel, 'find', () => ({
    select: () => ({ lean: async () => [{ _id: 'noir', name: 'Noir 30mm' }] }),
  }));
  t.mock.method(PanelDesign, 'countDocuments', async (filter) => {
    if (fail) throw new Error('Database unavailable');
    return filter._id ? filter._id.$in.length : designs.length;
  });
  t.mock.method(PanelDesign, 'aggregate', async (pipeline) => {
    lastPipeline = pipeline;
    const ids = pipeline[0].$match._id?.$in;
    const items = ids
      ? designs.filter((design) => ids.includes(design._id))
      : designs;
    return items.slice(
      pipeline[3].$skip,
      pipeline[3].$skip + pipeline[4].$limit
    );
  });
  const app = express();
  app.get('/projects', listDesigns());
  app.get('/components', listDesigns(true));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const get = async (path) => {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}${path}`
    );
    return { status: response.status, body: await response.json() };
  };

  const legacy = await get('/components');
  assert.deepEqual(legacy.body, designs);
  assert.deepEqual(lastFilter, { panelDimensions: [0, 0] });

  const second = await get('/projects?page=2&pageSize=12');
  assert.equal(second.status, 200);
  assert.equal(second.body.items.length, 12);
  assert.equal(second.body.items[0]._id, '12');
  assert.equal(second.body.total, 25);
  assert.equal(second.body.page, 2);
  assert.equal(second.body.pageSize, 12);
  assert.equal(second.body.totalPages, 3);
  assert.deepEqual(lastPipeline[2], {
    $sort: { sortArea: 1, name: 1, _id: 1 },
  });

  const last = await get('/projects?page=999');
  assert.equal(last.body.page, 3);
  assert.equal(last.body.items.length, 1);
  const searched = await get(
    '/projects?page=1&search=Noir%2030mm&showBasePanels=true'
  );
  assert.equal(searched.body.total, 25);
  assert.deepEqual(lastPipeline[0].$match.parts, {
    $not: { $elemMatch: { type: { $ne: 'hole' } } },
  });
  const empty = await get('/projects?page=2&search=Korean%20Lever');
  assert.deepEqual(empty.body, {
    items: [],
    total: 0,
    page: 1,
    pageSize: 12,
    totalPages: 1,
  });

  await get('/components?page=1');
  assert.deepEqual(lastPipeline[2], { $sort: { name: 1, _id: 1 } });
  for (const query of [
    'page=0',
    'page=-1',
    'page=1.5',
    'pageSize=49',
    'pageSize=0',
    'page=abc',
    'page=1&showBasePanels=yes',
    'search[x]=oops',
    `search=${'x'.repeat(501)}`,
  ]) {
    assert.equal((await get(`/projects?${query}`)).status, 400, query);
  }
  fail = true;
  const failure = await get('/projects?page=1');
  assert.equal(failure.status, 500);
  assert.equal(failure.body.error, 'Database unavailable');
});
