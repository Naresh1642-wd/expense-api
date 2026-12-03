require('dotenv').config();
const express = require('express');
const cors = require('cors');
const compression = require('compression');
const connectDB = require('./config/db');
const authRoutes = require('./routes/auth');
const expenseRoutes = require('./routes/expenses');
const aiRoutes = require('./routes/ai');
const budgetRoutes = require('./routes/budgets');
const goalRoutes = require('./routes/goals');
const recurringRoutes = require('./routes/recurring');
const analyticsRoutes = require('./routes/analytics');
const homeRoutes = require('./routes/home');
const { warmUp } = require('./services/aiService');

const app = express();

// Native app requests (Expo Go, built APK) don't send an Origin header at all, so CORS only
// matters for browser-based clients — the web preview and any future web dashboard.
const DEFAULT_ORIGINS = ['http://localhost:8081', 'http://localhost:19006', 'http://127.0.0.1:8081'];
const ENV_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);
const ALLOWED_ORIGINS = new Set([...DEFAULT_ORIGINS, ...ENV_ORIGINS]);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || ALLOWED_ORIGINS.has(origin)) return callback(null, true);
      callback(new Error('Not allowed by CORS'));
    },
  })
);
app.use(compression());
app.use(express.json({ limit: '10mb' }));

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'expense-tracker-api' });
});

app.use('/api/auth', authRoutes);
app.use('/api/expenses', expenseRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/budgets', budgetRoutes);
app.use('/api/goals', goalRoutes);
app.use('/api/recurring', recurringRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api', homeRoutes);

if (!process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET is required in .env');
}

// Vercel's serverless runtime `require()`s this file as a module instead of running it as the
// entrypoint, so the DB must connect here at module load — not only inside the local-server
// start() path below, which never runs there. Mongoose buffers queries issued before this
// resolves, so requests that arrive during a cold start still work as long as it connects
// within the buffering timeout.
connectDB(process.env.MONGODB_URI).catch((err) => {
  console.error('MongoDB connection failed:', err.message);
});

const PORT = process.env.PORT || 5000;

async function start() {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
    // Load the local model into memory in the background so the first AI request is fast.
    warmUp().then((ok) =>
      console.log(ok ? 'Local AI model warmed up' : 'Local AI (Ollama) not reachable yet')
    );
  });
}

if (require.main === module) {
  start().catch((err) => {
    console.error('Failed to start server:', err.message);
    process.exit(1);
  });
}

module.exports = app;
