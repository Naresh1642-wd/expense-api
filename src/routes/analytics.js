const express = require('express');
const auth = require('../middleware/auth');
const { getOverview } = require('../services/financeService');

const router = express.Router();
router.use(auth);

router.get('/overview', async (req, res) => {
  try {
    const months = Math.min(12, Math.max(2, Number(req.query.months) || 6));
    return res.json(await getOverview(req.userId, months));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
