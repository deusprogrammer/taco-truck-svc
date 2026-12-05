const normalize = (value) =>
  String(value ?? '')
    .toLowerCase()
    .replace(/[-_]/g, ' ');

function getPartNames(design, partTable) {
  const names = new Set();
  const visited = new Set();
  function visit(layout) {
    if (!layout || visited.has(layout)) return;
    visited.add(layout);
    if (layout !== design && layout.name) names.add(layout.name);
    for (const part of layout.parts || []) {
      if (part.name) names.add(part.name);
      if (part.partId) names.add(part.partId);
      const definition = partTable[part.type]?.[part.partId];
      if (definition?.name) names.add(definition.name);
      visit(part.layout);
      visit(definition?.layout);
    }
  }
  visit(design);
  return [...names];
}

function matchesSearch(design, search, partTable) {
  const partNames = getPartNames(design, partTable);
  const text = [design.name, ...partNames].map(normalize);
  const tokens = search.match(/(?:[\w.[\]]+:!?)?"[^"]*"|[^\s]+/g) || [];
  return tokens.every((token) => {
    const fieldMatch = token.match(/^([\w.[\]]+):(!?)(.*)$/);
    if (!fieldMatch)
      return text.some((name) =>
        name.includes(normalize(token.replace(/^"|"$/g, '')))
      );
    const [, field, negated, rawValue] = fieldMatch;
    const value = normalize(rawValue.replace(/^"|"$/g, ''));
    const fieldValue =
      field === 'part' || field === 'parts'
        ? partNames.join('\n')
        : field
            .replace(/\[(\d+)\]/g, '.$1')
            .split('.')
            .reduce(
              (object, key) => (object == null ? undefined : object[key]),
              design
            );
    const matches = fieldValue != null && normalize(fieldValue).includes(value);
    return negated ? !matches : matches;
  });
}

module.exports = { getPartNames, matchesSearch };
