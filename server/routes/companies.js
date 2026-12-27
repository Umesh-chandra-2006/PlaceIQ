/**
 * Company routes for CRM and intelligence.
 */
const express = require("express");
const router = express.Router();
const Company = require("../models/Company");
const { protect } = require("../middleware/auth");
const { requireRole } = require("../middleware/requireRole");
const paginate = require("../middleware/paginate");
const cacheMiddleware = require("../middleware/cache");

// Recruiter contacts and CRM notes are for placement staff only.
const forRole = (user, company) => {
  if (user.role !== "student") return company;
  const visible = company.toObject();
  for (const field of ["contactPerson", "contactEmail", "contactPhone", "notes"]) delete visible[field];
  return visible;
};

// @route   GET /api/companies
router.get("/", protect, paginate(), cacheMiddleware(60), async (req, res) => {
  try {
    const query = {
      $or: [
        { collegeId: req.user.collegeId },
        { collegeId: null }
      ]
    };
    const total = await Company.countDocuments(query);
    const companies = await Company.find(query)
      .skip(req.pagination.skip)
      .limit(req.pagination.limit);

    res.json({
      total,
      page: req.pagination.page,
      limit: req.pagination.limit,
      pages: Math.ceil(total / req.pagination.limit),
      data: companies.map(c => forRole(req.user, c))
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// @route   POST /api/companies
router.post("/", protect, requireRole("coordinator"), async (req, res) => {
  try {
    // Whitelist client-settable fields; collegeId is always derived from the
    // authenticated user so a coordinator can't create a cross-tenant company.
    const allowedFields = [
      "name", "status", "expectedVisitDate", "publicData", "historicalData",
      "contactPerson", "contactEmail", "contactPhone", "notes"
    ];
    const companyData = {};
    allowedFields.forEach(field => {
      if (req.body[field] !== undefined) companyData[field] = req.body[field];
    });

    const company = await Company.create({
      ...companyData,
      collegeId: req.user.collegeId
    });
    // Evict cached company listings for this tenant
    cacheMiddleware.clearCache(req.user.collegeId);
    res.status(201).json(company);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// @route   GET /api/companies/:id/intel
router.get("/:id/intel", protect, async (req, res) => {
  try {
    const company = await Company.findById(req.params.id);
    if (!company) return res.status(404).json({ error: "Company not found" });

    // Ensure company is global or belongs to the user's college
    if (company.collegeId && company.collegeId.toString() !== req.user.collegeId.toString()) {
      return res.status(403).json({ error: "Forbidden: Access to this company's intel is restricted" });
    }

    res.json(forRole(req.user, company));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// @route   PUT /api/companies/:id
// @desc    Update company contact, schedule, status, and CRM details
router.put("/:id", protect, requireRole("coordinator"), async (req, res) => {
  try {
    const company = await Company.findById(req.params.id);
    if (!company) return res.status(404).json({ error: "Company not found" });

    // Shared companies (no collegeId) are visible to every college, so no
    // single college may edit them.
    if (!company.collegeId || company.collegeId.toString() !== req.user.collegeId.toString()) {
      return res.status(403).json({ error: "Forbidden: Access denied to this company" });
    }

    const fieldsToUpdate = [
      "name", "status", "expectedVisitDate", "contactPerson",
      "contactEmail", "contactPhone", "notes", "publicData", "historicalData"
    ];

    fieldsToUpdate.forEach(field => {
      if (req.body[field] !== undefined) {
        company[field] = req.body[field];
      }
    });

    await company.save();
    // Evict cached company listings for this tenant
    cacheMiddleware.clearCache(req.user.collegeId);
    res.json(company);
  } catch (error) {
    console.error("Error updating company:", error);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
