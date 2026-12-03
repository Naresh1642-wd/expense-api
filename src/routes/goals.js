const express = require('express');
const auth = require('../middleware/auth');
const Goal = require('../models/Goal');

const router = express.Router();
router.use(auth);

router.get('/', async (req, res) => {
  try {
    const goals = await Goal.find({ userId: req.userId }).sort({ createdAt: -1 }).lean();
    return res.json({ goals });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/', async (req, res) => {
  try {
    const { name, emoji, targetAmount, savedAmount, deadline } = req.body;
    if (!name || !Number(targetAmount) || Number(targetAmount) <= 0) {
      return res.status(400).json({ error: 'Name and a positive target amount are required' });
    }
    const goal = await Goal.create({
      userId: req.userId,
      name,
      emoji: emoji || '🎯',
      targetAmount: Number(targetAmount),
      savedAmount: Math.max(0, Number(savedAmount) || 0),
      deadline: deadline ? new Date(deadline) : null,
    });
    return res.status(201).json({ goal });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// Add (or subtract, with a negative amount) money saved towards a goal.
router.post('/:id/contribute', async (req, res) => {
  try {
    const amount = Number(req.body.amount);
    if (!Number.isFinite(amount) || amount === 0) {
      return res.status(400).json({ error: 'A non-zero amount is required' });
    }
    const goal = await Goal.findOne({ _id: req.params.id, userId: req.userId });
    if (!goal) return res.status(404).json({ error: 'Goal not found' });
    goal.savedAmount = Math.max(0, goal.savedAmount + amount);
    await goal.save();
    return res.json({ goal });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const deleted = await Goal.findOneAndDelete({ _id: req.params.id, userId: req.userId });
    if (!deleted) return res.status(404).json({ error: 'Goal not found' });
    return res.json({ deletedId: req.params.id });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

module.exports = router;
