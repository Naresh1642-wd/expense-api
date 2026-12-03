const express = require('express');
const auth = require('../middleware/auth');
const Budget = require('../models/Budget');
const { CATEGORIES } = require('../models/Expense');
const { getBudgetsWithSpend } = require('../services/financeService');

const router = express.Router();
router.use(auth);

router.get('/', async (req, res) => {
  try {
    return res.json({ budgets: await getBudgetsWithSpend(req.userId) });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Create or update the budget for a category.
router.put('/:category', async (req, res) => {
  try {
    const { category } = req.params;
    const limit = Number(req.body.limit);
    if (!CATEGORIES.includes(category)) {
      return res.status(400).json({ error: 'Unknown category' });
    }
    if (!Number.isFinite(limit) || limit <= 0) {
      return res.status(400).json({ error: 'A positive limit is required' });
    }
    await Budget.findOneAndUpdate(
      { userId: req.userId, category },
      { limit },
      { upsert: true, new: true, runValidators: true }
    );
    return res.json({ budgets: await getBudgetsWithSpend(req.userId) });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.delete('/:category', async (req, res) => {
  try {
    await Budget.findOneAndDelete({ userId: req.userId, category: req.params.category });
    return res.json({ budgets: await getBudgetsWithSpend(req.userId) });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

module.exports = router;
