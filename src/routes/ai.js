const express = require('express');
const auth = require('../middleware/auth');
const Expense = require('../models/Expense');
const {
  getAiStatus,
  parseExpenseText,
  parseReceiptImage,
  generateSpendingInsights,
  chatAboutFinances,
} = require('../services/aiService');
const { buildChatContext, buildInsightFacts } = require('../services/financeService');

const router = express.Router();
router.use(auth);

router.get('/status', async (_req, res) => {
  res.json(await getAiStatus());
});

router.post('/parse-text', async (req, res) => {
  try {
    const { text, autoSave } = req.body;
    if (!text || !String(text).trim()) {
      return res.status(400).json({ error: 'text is required' });
    }

    const parsed = await parseExpenseText(String(text).trim());
    if (autoSave && parsed.amount > 0) {
      const expense = await Expense.create({ ...parsed, userId: req.userId, source: 'ai_text' });
      return res.status(201).json({ parsed, expense });
    }
    return res.json({ parsed });
  } catch (err) {
    return res.status(502).json({ error: err.message });
  }
});

router.post('/scan-receipt', async (req, res) => {
  try {
    const { imageBase64, autoSave } = req.body;
    if (!imageBase64) {
      return res.status(400).json({ error: 'imageBase64 is required' });
    }

    const parsed = await parseReceiptImage(imageBase64);
    if (autoSave && parsed.amount > 0) {
      const expense = await Expense.create({ ...parsed, userId: req.userId, source: 'ai_receipt' });
      return res.status(201).json({ parsed, expense });
    }
    return res.json({ parsed });
  } catch (err) {
    return res.status(502).json({ error: err.message });
  }
});

router.get('/insights', async (req, res) => {
  try {
    const { facts, spent, topCategory } = await buildInsightFacts(req.userId);
    if (spent === 0) {
      return res.json({
        insights:
          '- No expenses logged this month yet.\n- Add a few expenses and I will analyse your spending.',
      });
    }
    const insights = await generateSpendingInsights({ facts, topCategory });
    return res.json({ insights });
  } catch (err) {
    return res.status(502).json({ error: err.message });
  }
});

router.post('/chat', async (req, res) => {
  try {
    const { messages } = req.body;
    if (!Array.isArray(messages) || !messages.length) {
      return res.status(400).json({ error: 'messages is required' });
    }
    const context = await buildChatContext(req.userId);
    const reply = await chatAboutFinances({ context, history: messages });
    return res.json({ reply });
  } catch (err) {
    return res.status(502).json({ error: err.message });
  }
});

module.exports = router;
