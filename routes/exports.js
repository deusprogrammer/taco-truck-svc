const express = require('express');
const { exportStep } = require('../utils/stepExport');
const router = express.Router();
let activeExports = 0;

router.post('/step', async (req, res) => {
  const { topDxf, bottomDxf, topThickness, bottomThickness } = req.body || {};
  if (
    ![topDxf, bottomDxf].every(
      (value) =>
        typeof value === 'string' &&
        value.length > 0 &&
        Buffer.byteLength(value) <= 5 * 1024 * 1024
    ) ||
    ![topThickness, bottomThickness].every(
      (value) =>
        typeof value === 'number' &&
        Number.isFinite(value) &&
        value > 0 &&
        value <= 100
    )
  ) {
    return res.status(400).json({
      error:
        'Provide two DXF profiles (max 5 MB each) and numeric thicknesses greater than 0 and at most 100 mm.',
    });
  }
  if (activeExports >= 2) {
    return res
      .status(429)
      .json({ error: 'STEP exporter is busy. Please retry shortly.' });
  }
  activeExports += 1;
  try {
    const step = await exportStep({
      topDxf,
      bottomDxf,
      topThickness,
      bottomThickness,
    });
    res.setHeader('Content-Disposition', 'attachment; filename="panel.step"');
    return res.type('application/step').send(step);
  } catch (error) {
    if (error.code === 'ENOENT' || /No module named/.test(error.stderr || '')) {
      return res.status(503).json({
        error:
          'STEP CAD runtime is unavailable. Install the service Python requirements or use its Docker image.',
      });
    }
    if (error.killed) {
      return res.status(504).json({
        error:
          'STEP export exceeded the two-minute limit. Simplify the vector geometry and retry.',
      });
    }
    if (error.code === 1) {
      const line = (error.stderr || '').trim().split('\n').pop();
      try {
        const result = JSON.parse(line);
        if (typeof result.error === 'string')
          return res.status(422).json({ error: result.error });
      } catch (parseError) {
        console.error('Unrecognized STEP worker failure:', error.stderr);
      }
    }
    console.error('STEP export failed:', error.message);
    return res.status(500).json({ error: 'Could not generate the STEP file.' });
  } finally {
    activeExports -= 1;
  }
});

module.exports = router;
