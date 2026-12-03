const express = require('express');
const mongoose = require('mongoose');
const Expense = require('../models/Expense');
const auth = require('../middleware/auth');

const router = express.Router();
router.use(auth);

function buildMonthRange(monthParam) {
  const now = new Date();
  let year = now.getUTCFullYear();
  let month = now.getUTCMonth();

  if (monthParam && /^\d{4}-\d{2}$/.test(monthParam)) {
    const [y, m] = monthParam.split('-').map(Number);
    year = y;
    month = m - 1;
  }

  const start = new Date(Date.UTC(year, month, 1));
  const end = new Date(Date.UTC(year, month + 1, 1));
  return { start, end };
}

router.get('/', async (req, res) => {
  try {
    const filter = { userId: req.userId };
    if (req.query.category) filter.category = req.query.category;
    if (req.query.type) filter.type = req.query.type;
    if (req.query.month) {
      const { start, end } = buildMonthRange(req.query.month);
      filter.date = { $gte: start, $lt: end };
    }

    if (req.query.q) {
      const safe = String(req.query.q).trim().slice(0, 60).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (safe) {
        const rx = new RegExp(safe, 'i');
        filter.$or = [{ title: rx }, { merchant: rx }, { notes: rx }];
      }
    }
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 200));

    const expenses = await Expense.find(filter).sort({ date: -1, createdAt: -1 }).limit(limit).lean();
    return res.json({ expenses });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.get('/summary', async (req, res) => {
  try {
    const { start, end } = buildMonthRange(req.query.month);
    const userObjectId = new mongoose.Types.ObjectId(req.userId);

    const [totals, byCategory] = await Promise.all([
      Expense.aggregate([
        { $match: { userId: userObjectId, date: { $gte: start, $lt: end } } },
        { $group: { _id: '$type', total: { $sum: '$amount' }, count: { $sum: 1 } } },
      ]),
      Expense.aggregate([
        { $match: { userId: userObjectId, type: 'expense', date: { $gte: start, $lt: end } } },
        { $group: { _id: '$category', total: { $sum: '$amount' }, count: { $sum: 1 } } },
        { $sort: { total: -1 } },
      ]),
    ]);

    const expenseTotal = totals.find((t) => t._id === 'expense')?.total || 0;
    const incomeTotal = totals.find((t) => t._id === 'income')?.total || 0;

    return res.json({
      period: { start, end },
      totalExpense: Math.round(expenseTotal * 100) / 100,
      totalIncome: Math.round(incomeTotal * 100) / 100,
      balance: Math.round((incomeTotal - expenseTotal) * 100) / 100,
      categories: byCategory.map((c) => ({
        category: c._id,
        total: Math.round(c.total * 100) / 100,
        count: c.count,
      })),
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/', async (req, res) => {
  try {
    const { title, amount, type, category, merchant, notes, date, source } = req.body;
    if (!title || !amount || Number(amount) <= 0) {
      return res.status(400).json({ error: 'Title and a positive amount are required' });
    }

    const expense = await Expense.create({
      userId: req.userId,
      title,
      amount: Number(amount),
      type: type || 'expense',
      category: category || 'Other',
      merchant: merchant || '',
      notes: notes || '',
      date: date ? new Date(date) : new Date(),
      source: source || 'manual',
    });

    return res.status(201).json({ expense });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.patch('/:id', async (req, res) => {
  try {
    const allowed = ['title', 'amount', 'type', 'category', 'merchant', 'notes', 'date'];
    const updates = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }

    const expense = await Expense.findOneAndUpdate(
      { _id: req.params.id, userId: req.userId },
      updates,
      { new: true, runValidators: true }
    );
    if (!expense) {
      return res.status(404).json({ error: 'Expense not found' });
    }
    return res.json({ expense });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const deleted = await Expense.findOneAndDelete({ _id: req.params.id, userId: req.userId });
    if (!deleted) {
      return res.status(404).json({ error: 'Expense not found' });
    }
    return res.json({ deletedId: req.params.id });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

module.exports = router;
