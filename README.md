# Taco Truck service

## Project library API

`GET /projects` and `GET /components` accept:

- `page`: positive integer, default 1.
- `pageSize`: positive integer from 1 to 48, default 12.
- `search`: up to 500 characters; matches names and used part names/IDs, including
  nested custom layouts and current names of referenced user parts.
- `showBasePanels=true`: projects with only holes or no parts.

Supplying `page` or `pageSize` returns
`{ items, total, page, pageSize, totalPages }`. Pages beyond the final page are
clamped; empty results return page 1 and totalPages 1. Projects are sorted by panel
area, then name and ID; components by name and ID. Requests without pagination
retain the legacy array response for existing consumers such as component import.

Search supports words (all must match), quoted phrases, `part:"Korean Lever"`,
field paths such as `panelDimensions[0]:300`, and negation such as
`owner:!username`. Text matching is case-insensitive and treats hyphens/underscores
as spaces. Search resolves existing design metadata at read time, so no database
migration or re-saving old designs is required. Search scans matching metadata;
only the requested page of full designs is returned. Unfiltered pagination is
performed in MongoDB.

Run library tests with `node --test tests/*.test.js`.

## STEP export

`POST /exports/step` accepts `{ topDxf, bottomDxf, topThickness, bottomThickness }`
and returns an `application/step` attachment. DXF profiles must be closed,
manufacturing contours in millimeters (max 5 MB each). Thicknesses
must be numeric, greater than 0 and at most 100 mm. Top material occupies
`0 <= Y <= topThickness`; bottom occupies `-bottomThickness <= Y <= 0`.
DXF XY is mapped to XZ, and the layers are fused into one validated solid.
The fused solid is reflected about the panel's X midpoint so its top view
(looking from +Y with +Z up) retains the designer's left/right orientation.
This preserves panel bounds and does not affect SVG/DXF exports.

The Docker image installs the pinned Python requirements. For a non-Docker
service, install `requirements.txt` in a Python virtual environment and set
`STEP_PYTHON` to that environment's Python executable. Exports use isolated
temporary directories, deleted after each request. Up to two workers run at a
time, with a two-minute timeout. Invalid geometry returns 422, unavailable runtime
503, timeout 504, and a busy exporter 429. Production uses the same JWT middleware
as other routes. No project is saved or modified by export.

Run CAD round-trip tests in the built preview container with
`docker exec taco-truck-preview-service-1 /opt/cad/bin/python tests/step_geometry_test.py`.
They verify a re-imported STEP solid's volume, layer cross-sections, bounds,
rounded contours, and invalid profile rejection. The worker uses the pinned
CadQuery DXF converters, checks every curve was converted, and groups drawing
layers together before constructing holes. Interior cutouts are subtracted as
a union, so overlapping or touching bottom-layer clearances form one opening.
Cutouts must remain fully inside the panel outline; detached contours and
cutouts touching or crossing the panel edge are rejected.
Overlapping cutouts can leave material islands in a layer; these are retained
when the other layer connects them. The final fused result must be one solid.
