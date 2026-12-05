const PanelDesign = require('../models/componentModel');
const PartModel = require('../models/partModel');
const { partTable } = require('../data/parts.table');
const { matchesSearch } = require('./projectSearch');

const projectFilter = {
  $or: [
    { 'panelDimensions.0': { $ne: 0 } },
    { 'panelDimensions.1': { $ne: 0 } },
  ],
};

// Requests without pagination retain the array response used by component import.
const listDesigns =
  (components = false) =>
  async (req, res) => {
    try {
      const filter = components
        ? { panelDimensions: [0, 0] }
        : { ...projectFilter };
      const paginated =
        req.query.page !== undefined || req.query.pageSize !== undefined;
      const page = Number(req.query.page ?? 1);
      const pageSize = Number(req.query.pageSize ?? 12);
      const search = req.query.search ?? '';
      if (
        (paginated &&
          (!Number.isSafeInteger(page) ||
            page < 1 ||
            !Number.isSafeInteger(pageSize) ||
            pageSize < 1 ||
            pageSize > 48)) ||
        typeof search !== 'string' ||
        search.length > 500 ||
        (req.query.showBasePanels !== undefined &&
          !['true', 'false'].includes(req.query.showBasePanels))
      ) {
        return res.status(400).json({
          error:
            'Invalid query. Use positive integer page/pageSize (max 48), search (max 500 characters), and showBasePanels=true or false.',
        });
      }
      if (!components && req.query.showBasePanels === 'true') {
        filter.parts = { $not: { $elemMatch: { type: { $ne: 'hole' } } } };
      }
      if (search.trim()) {
        // Search metadata only; resolve current custom-part names, including old projects.
        const [designs, userParts] = await Promise.all([
          PanelDesign.find(filter)
            .select('-panelModel -parts.modelTree')
            .lean(),
          PartModel.find().select('name').lean(),
        ]);
        const table = {
          ...partTable,
          user: Object.fromEntries(
            userParts.map((part) => [String(part._id), part])
          ),
        };
        filter._id = {
          $in: designs
            .filter((design) => matchesSearch(design, search, table))
            .map((design) => design._id),
        };
      }
      if (!paginated) return res.json(await PanelDesign.find(filter));

      const total = await PanelDesign.countDocuments(filter);
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const currentPage = Math.min(page, totalPages);
      const pipeline = [
        { $match: filter },
        {
          $addFields: {
            sortArea: {
              $multiply: [
                { $ifNull: [{ $arrayElemAt: ['$panelDimensions', 0] }, 0] },
                { $ifNull: [{ $arrayElemAt: ['$panelDimensions', 1] }, 0] },
              ],
            },
          },
        },
        {
          $sort: components
            ? { name: 1, _id: 1 }
            : { sortArea: 1, name: 1, _id: 1 },
        },
        { $skip: (currentPage - 1) * pageSize },
        { $limit: pageSize },
        { $project: { sortArea: 0 } },
      ];
      const items = await PanelDesign.aggregate(pipeline);
      return res.json({
        items,
        total,
        page: currentPage,
        pageSize,
        totalPages,
      });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  };

module.exports = { listDesigns };
