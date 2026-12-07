const { execFile } = require('child_process');
const { promisify } = require('util');
const { mkdtemp, writeFile, readFile, rm } = require('fs/promises');
const os = require('os');
const path = require('path');

const execute = promisify(execFile);

async function exportStep({
  topDxf,
  bottomDxf,
  topThickness,
  bottomThickness,
}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'taco-truck-step-'));
  try {
    const top = path.join(directory, 'top.dxf');
    const bottom = path.join(directory, 'bottom.dxf');
    const output = path.join(directory, 'panel.step');
    await Promise.all([writeFile(top, topDxf), writeFile(bottom, bottomDxf)]);
    await execute(
      process.env.STEP_PYTHON || 'python3',
      [
        path.join(__dirname, 'export_step.py'),
        top,
        bottom,
        output,
        String(topThickness),
        String(bottomThickness),
      ],
      { timeout: 120000, maxBuffer: 1024 * 1024 }
    );
    const data = await readFile(output);
    if (!data.toString('ascii', 0, 32).startsWith('ISO-10303-21;')) {
      throw new Error('CAD exporter did not produce a STEP file');
    }
    return data;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

module.exports = { exportStep };
