const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const auth = require('../middleware/auth');

const router = express.Router();

function signToken(userId) {
  return jwt.sign({ sub: userId }, process.env.JWT_SECRET, { expiresIn: '30d' });
}

function sanitizeUser(user) {
  return {
    id: user._id,
    name: user.name,
    email: user.email,
    currency: user.currency,
    monthlyBudget: user.monthlyBudget,
  };
}

router.post('/register', async (req, res) => {
  try {
    const { name, email, password, currency, monthlyBudget } = req.body;
    if (!name || !email || !password || password.length < 6) {
      return res
        .status(400)
        .json({ error: 'Name, email, and a password of at least 6 characters are required' });
    }

    const existing = await User.findOne({ email: email.toLowerCase().trim() });
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const user = await User.create({
      name,
      email,
      passwordHash,
      currency: currency || 'INR',
      monthlyBudget: Number(monthlyBudget) || 0,
    });

    return res.status(201).json({
      token: signToken(user._id),
      user: sanitizeUser(user),
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const user = await User.findOne({ email: email.toLowerCase().trim() }).select('+passwordHash');
    if (!user || !(await user.comparePassword(password))) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    return res.json({
      token: signToken(user._id),
      user: sanitizeUser(user),
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.get('/me', auth, async (req, res) => {
  const user = await User.findById(req.userId);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }
  return res.json({ user: sanitizeUser(user) });
});

router.patch('/me', auth, async (req, res) => {
  try {
    const updates = {};
    if (req.body.name !== undefined) updates.name = String(req.body.name).trim();
    if (req.body.currency !== undefined) updates.currency = String(req.body.currency).toUpperCase();
    if (req.body.monthlyBudget !== undefined) {
      updates.monthlyBudget = Math.max(0, Number(req.body.monthlyBudget) || 0);
    }

    const user = await User.findByIdAndUpdate(req.userId, updates, { new: true });
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    return res.json({ user: sanitizeUser(user) });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

module.exports = router;
