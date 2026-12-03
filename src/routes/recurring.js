const express = require('express');
const auth = require('../middleware/auth');
const Recurring = require('../models/Recurring');
const { processRecurring } = require('../services/financeService');

const router = express.Router();
router.use(auth);

// Listing first posts anything that has come due, so the list is always current.
router.get('/', async (req, res) => {
  try {
    const posted = await processRecurring(req.userId);
    const items = await Recurring.find({ userId: req.userId }).sort({ active: -1, nextDate: 1 }).lean();
    return res.json({ items, postedCount: posted.length });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/', async (req, res) => {
  try {
    const { title, amount, type, category, frequency, nextDate } = req.body;
    if (!title || !Number(amount) || Number(amount) <= 0) {
      return res.status(400).json({ error: 'Title and a positive amount are required' });
    }
    const item = await Recurring.create({
      userId: req.userId,
      title,
      amount: Number(amount),
      type: type || 'expense',
      category: category || 'Bills',
      frequency: frequency || 'monthly',
      nextDate: nextDate ? new Date(nextDate) : new Date(),
    });
    // If the first date is today or in the past, post it right away.
    await processRecurring(req.userId);
    return res.status(201).json({ item: await Recurring.findById(item._id) });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.patch('/:id', async (req, res) => {
  try {
    const allowed = ['title', 'amount', 'type', 'category', 'frequency', 'nextDate', 'active'];
    const updates = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }
    const item = await Recurring.findOneAndUpdate(
      { _id: req.params.id, userId: req.userId },
      updates,
      { new: true, runValidators: true }
    );
    if (!item) return res.status(404).json({ error: 'Recurring item not found' });
    return res.json({ item });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const deleted = await Recurring.findOneAndDelete({ _id: req.params.id, userId: req.userId });
    if (!deleted) return res.status(404).json({ error: 'Recurring item not found' });
    return res.json({ deletedId: req.params.id });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

module.exports = router;
