const express = require('express');
const auth = require('../middleware/auth');
const Expense = require('../models/Expense');
const Goal = require('../models/Goal');
const Recurring = require('../models/Recurring');
const { getOverview, getBudgetsWithSpend, processRecurring } = require('../services/financeService');

const router = express.Router();
router.use(auth);

const listRecurring = (userId) =>
  Recurring.find({ userId }).sort({ active: -1, nextDate: 1 }).lean();

// Everything the Home screen needs in a single round trip.
router.get('/home', async (req, res) => {
  try {
    // Post anything that has come due first so the numbers below include it.
    await processRecurring(req.userId);
    const [overview, expenses, budgets, recurring] = await Promise.all([
      getOverview(req.userId, 6),
      Expense.find({ userId: req.userId }).sort({ date: -1, createdAt: -1 }).limit(6).lean(),
      getBudgetsWithSpend(req.userId),
      listRecurring(req.userId),
    ]);
    return res.json({ overview, expenses, budgets, recurring });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Everything the Plan screen needs in a single round trip.
router.get('/plan', async (req, res) => {
  try {
    await processRecurring(req.userId);
    const [budgets, goals, recurring, overview] = await Promise.all([
      getBudgetsWithSpend(req.userId),
      Goal.find({ userId: req.userId }).sort({ createdAt: -1 }).lean(),
      listRecurring(req.userId),
      getOverview(req.userId, 2),
    ]);
    return res.json({ budgets, goals, items: recurring, overview });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
