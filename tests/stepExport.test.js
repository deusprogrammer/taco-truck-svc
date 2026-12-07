const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const worker = require('../utils/stepExport');
const { readdir, mkdtemp, writeFile, rm } = require('fs/promises');
const os = require('os');
const path = require('path');
const { promisify } = require('util');
const execute = promisify(require('child_process').execFile);

test('STEP endpoint validates input, limits concurrency, and reports worker failures', async (t) => {
  let implementation = async () =>
    Buffer.from('ISO-10303-21;\nEND-ISO-10303-21;');
  t.mock.method(worker, 'exportStep', (...args) => implementation(...args));
  const app = express();
  app.use(express.json({ limit: '12mb' }));
  app.use('/exports', require('../routes/exports'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const payload = {
    topDxf: 'top',
    bottomDxf: 'bottom',
    topThickness: 3,
    bottomThickness: 4,
  };
  const post = (body = payload) =>
    fetch(`http://127.0.0.1:${server.address().port}/exports/step`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  const valid = await post();
  assert.equal(valid.status, 200);
  assert.match(valid.headers.get('content-type'), /application\/step/);
  assert.match(valid.headers.get('content-disposition'), /panel.step/);
  assert.match(await valid.text(), /^ISO-10303-21;/);
  for (const changes of [
    { topDxf: '' },
    { bottomDxf: null },
    { topDxf: 'x'.repeat(5 * 1024 * 1024 + 1) },
    { topThickness: 0 },
    { bottomThickness: -1 },
    { topThickness: '3' },
    { bottomThickness: 101 },
    { bottomThickness: null },
  ]) {
    const response = await post({ ...payload, ...changes });
    assert.equal(response.status, 400);
    assert.ok((await response.json()).error);
  }
  t.mock.method(console, 'error', () => {});
  for (const [error, status] of [
    [{ code: 'ENOENT' }, 503],
    [
      { code: 1, stderr: "ModuleNotFoundError: No module named 'cadquery'" },
      503,
    ],
    [{ killed: true }, 504],
    [{ code: 1, stderr: '{"error":"Open contour"}' }, 422],
    [{ code: 1, stderr: 'unrecognized failure' }, 500],
    [{ message: 'disk error' }, 500],
  ]) {
    implementation = async () => {
      throw error;
    };
    const response = await post();
    assert.equal(response.status, status);
    assert.ok((await response.json()).error);
  }
  const releases = [];
  let bothStarted;
  const started = new Promise((resolve) => {
    bothStarted = resolve;
  });
  implementation = () =>
    new Promise((resolve) => {
      releases.push(resolve);
      if (releases.length === 2) bothStarted();
    });
  const first = post();
  const second = post();
  await started;
  const busy = await post();
  assert.equal(busy.status, 429);
  await busy.text();
  releases.forEach((resolve) => resolve(Buffer.from('ISO-10303-21;')));
  for (const response of await Promise.all([first, second])) {
    assert.equal(response.status, 200);
    await response.text();
  }
  implementation = async () => Buffer.from('ISO-10303-21;');
  assert.equal((await post()).status, 200);
});

test('STEP worker cleans up temporary files on executable failure', async () => {
  const before = (await readdir(os.tmpdir())).filter((name) =>
    name.startsWith('taco-truck-step-')
  );
  const oldPython = process.env.STEP_PYTHON;
  process.env.STEP_PYTHON = '/missing-taco-truck-python';
  try {
    await assert.rejects(
      worker.exportStep({
        topDxf: 'top',
        bottomDxf: 'bottom',
        topThickness: 3,
        bottomThickness: 3,
      }),
      { code: 'ENOENT' }
    );
  } finally {
    if (oldPython === undefined) delete process.env.STEP_PYTHON;
    else process.env.STEP_PYTHON = oldPython;
  }
  const after = (await readdir(os.tmpdir())).filter((name) =>
    name.startsWith('taco-truck-step-')
  );
  assert.deepEqual(after, before);
});

test(
  'real worker STEP output reimports as one solid with exact layer bounds and volume',
  {
    skip: !process.env.STEP_PYTHON,
  },
  async () => {
    const makerjs = require('makerjs');
    const profile = (radius) =>
      makerjs.exporter.toDXF(
        {
          models: { panel: new makerjs.models.Rectangle(100, 60) },
          paths: { hole: new makerjs.paths.Circle([50, 30], radius) },
        },
        { units: 'mm' }
      );
    const before = (await readdir(os.tmpdir())).filter((name) =>
      name.startsWith('taco-truck-step-')
    );
    const step = await worker.exportStep({
      topDxf: profile(5),
      bottomDxf: profile(8),
      topThickness: 2,
      bottomThickness: 4,
    });
    const directory = await mkdtemp(
      path.join(os.tmpdir(), 'step-roundtrip-test-')
    );
    try {
      const file = path.join(directory, 'panel.step');
      await writeFile(file, step);
      const { stdout } = await execute(process.env.STEP_PYTHON, [
        '-c',
        'import cadquery as cq,json,sys;s=cq.importers.importStep(sys.argv[1]).val();b=s.BoundingBox();print(json.dumps({"valid":s.isValid(),"solids":len(s.Solids()),"volume":s.Volume(),"ymin":b.ymin,"ymax":b.ymax}))',
        file,
      ]);
      const result = JSON.parse(stdout);
      assert.equal(result.valid, true);
      assert.equal(result.solids, 1);
      assert.ok(Math.abs(result.ymin + 4) < 1e-5);
      assert.ok(Math.abs(result.ymax - 2) < 1e-5);
      assert.ok(
        Math.abs(
          result.volume -
            ((6000 - Math.PI * 25) * 2 + (6000 - Math.PI * 64) * 4)
        ) < 1e-4
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
    const after = (await readdir(os.tmpdir())).filter((name) =>
      name.startsWith('taco-truck-step-')
    );
    assert.deepEqual(after, before);
  }
);
