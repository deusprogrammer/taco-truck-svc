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
