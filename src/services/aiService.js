const { CATEGORIES } = require('../models/Expense');

const OLLAMA_URL = () => (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
const TEXT_MODEL = () => process.env.OLLAMA_MODEL || 'qwen2.5:3b';
const VISION_MODEL = () => process.env.OLLAMA_VISION_MODEL || 'qwen2.5vl:3b';
const TIMEOUT_MS = () => Number(process.env.OLLAMA_TIMEOUT_MS) || 180000;

async function ollamaFetch(path, { method = 'POST', body, timeoutMs } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs || TIMEOUT_MS());
  try {
    const res = await fetch(`${OLLAMA_URL()}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      console.error('AI backend error', res.status, text.slice(0, 300));
      throw new Error('AI is unavailable right now. Please try again in a moment.');
    }
    return await res.json();
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('AI took too long to respond. Please try again.');
    }
    if (err.cause && (err.cause.code === 'ECONNREFUSED' || err.cause.code === 'ENOTFOUND')) {
      throw new Error('AI is unavailable right now. Please try again in a moment.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** Reports whether Ollama is reachable and which of the configured models are installed. */
async function getAiStatus() {
  const status = {
    provider: 'ollama',
    online: false,
    textModel: TEXT_MODEL(),
    visionModel: VISION_MODEL(),
    textReady: false,
    visionReady: false,
  };
  try {
    const data = await ollamaFetch('/api/tags', { method: 'GET', timeoutMs: 3000 });
    const names = (data.models || []).map((m) => m.name || m.model);
    const has = (wanted) =>
      names.some((n) => n === wanted || n === `${wanted}:latest` || n.split(':')[0] === wanted);
    status.online = true;
    status.textReady = has(TEXT_MODEL());
    status.visionReady = has(VISION_MODEL());
    status.installed = names;
  } catch (err) {
    status.error = err.message;
  }
  return status;
}

async function chatLocal({ model, messages, format, temperature = 0.1, maxTokens }) {
  const data = await ollamaFetch('/api/chat', {
    body: {
      model,
      messages,
      stream: false,
      format,
      keep_alive: '1h',
      options: { temperature, ...(maxTokens ? { num_predict: maxTokens } : {}) },
    },
  });
  return (data.message?.content || '').trim();
}

function extractJson(text) {
  const cleaned = String(text).trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : cleaned;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) return JSON.parse(candidate.slice(start, end + 1));
    throw new Error('AI returned an unreadable answer. Please try again.');
  }
}

const EXPENSE_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    amount: { type: 'number' },
    type: { type: 'string', enum: ['expense', 'income'] },
    category: { type: 'string', enum: CATEGORIES },
    merchant: { type: 'string' },
    notes: { type: 'string' },
    date: { type: 'string' },
  },
  required: ['title', 'amount', 'type', 'category'],
};

const pad = (n) => String(n).padStart(2, '0');
const localKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// Noon local time keeps the calendar day stable whatever timezone the client is in.
const noonIso = (key) => new Date(`${key}T12:00:00`).toISOString();

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/**
 * Small models are unreliable at date arithmetic, so relative phrases are resolved here.
 * Returns a YYYY-MM-DD key, or null when the text has no relative date.
 */
function resolveRelativeDate(text) {
  const t = String(text).toLowerCase();
  const now = new Date();
  const back = (days) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
    return localKey(d);
  };

  if (/\bday before yesterday\b/.test(t)) return back(2);
  if (/\byesterday\b|\blast night\b/.test(t)) return back(1);
  const ago = t.match(/\b(\d{1,2})\s+days?\s+ago\b/);
  if (ago) return back(Number(ago[1]));
  if (/\blast week\b/.test(t)) return back(7);
  const wd = t.match(/\b(?:last|on)\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
  if (wd) {
    const diff = (now.getDay() - WEEKDAYS.indexOf(wd[1]) + 7) % 7 || 7;
    return back(diff);
  }
  if (/\b(today|tonight|this morning|this evening)\b/.test(t)) return back(0);
  return null;
}

function normalizeParsedExpense(raw, sourceText) {
  const category = CATEGORIES.includes(raw.category) ? raw.category : 'Other';
  const type = raw.type === 'income' ? 'income' : 'expense';
  const amount = Number(String(raw.amount ?? '').replace(/[^0-9.]/g, ''));

  const todayKey = localKey(new Date());
  let dateKey = resolveRelativeDate(sourceText || '');
  if (!dateKey && /^\d{4}-\d{2}-\d{2}/.test(String(raw.date || ''))) {
    const candidate = String(raw.date).slice(0, 10);
    const age = (new Date(`${todayKey}T12:00:00`) - new Date(`${candidate}T12:00:00`)) / 86400000;
    // Ignore dates in the future or implausibly old; they are model mistakes.
    if (Number.isFinite(age) && age >= 0 && age <= 370) dateKey = candidate;
  }

  return {
    title: String(raw.title || raw.merchant || 'Expense').slice(0, 120),
    amount: Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : 0,
    type,
    category,
    merchant: String(raw.merchant || '').slice(0, 80),
    notes: String(raw.notes || '').slice(0, 500),
    date: noonIso(dateKey || todayKey),
  };
}

async function parseExpenseText(text) {
  const today = localKey(new Date());
  const system = [
    'You turn short personal-finance messages into a single structured transaction.',
    `Today is ${today}. date is YYYY-MM-DD; use today unless the message gives an explicit calendar date.`,
    `category must be exactly one of: ${CATEGORIES.join(', ')}.`,
    'Use type "income" only for money received (salary, refund, gift received); otherwise "expense".',
    'amount is a plain number with no currency symbol. title is short (2-5 words). merchant is the shop/vendor if mentioned, else "".',
    'Write every text field (title, merchant, notes) in English, no matter what language the message is written in.',
  ].join('\n');

  const reply = await chatLocal({
    model: TEXT_MODEL(),
    format: EXPENSE_SCHEMA,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: text },
    ],
  });
  return normalizeParsedExpense(extractJson(reply), text);
}

async function parseReceiptImage(imageBase64) {
  const today = localKey(new Date());
  const prompt = [
    'Read this receipt or bill and extract one transaction.',
    `category must be exactly one of: ${CATEGORIES.join(', ')}.`,
    'amount is the final total paid, as a plain number. merchant is the store name.',
    `notes is a one-line summary of the items. date is YYYY-MM-DD (use ${today} if unreadable). type is "expense".`,
    'Write the title, merchant and notes in English, even if the receipt itself is printed in another language.',
  ].join('\n');

  const reply = await chatLocal({
    model: VISION_MODEL(),
    format: EXPENSE_SCHEMA,
    messages: [{ role: 'user', content: prompt, images: [imageBase64] }],
  });
  return normalizeParsedExpense(extractJson(reply));
}

async function generateSpendingInsights({ facts, topCategory }) {
  const reply = await chatLocal({
    model: TEXT_MODEL(),
    temperature: 0.3,
    maxTokens: 260,
    messages: [
      {
        role: 'system',
        content:
          'You are a friendly personal finance coach talking directly to the user ("you"). ' +
          'You are given verified facts. Turn them into 3 or 4 short bullet points, each starting with "- ". ' +
          'Use only the numbers and categories in the facts; never invent figures. ' +
          'Only say a budget is over or exceeded if a fact says OVER or exceeded. ' +
          `The third bullet must be one concrete, practical money-saving tip for the ${topCategory || 'biggest'} category. ` +
          'No preamble, no headings. Always write your reply in English.',
      },
      { role: 'user', content: `Facts:\n${facts.map((f) => `- ${f}`).join('\n')}` },
    ],
  });
  return reply;
}

/**
 * Chat grounded in the user's own data. All arithmetic is done server-side and passed in
 * `context`, because small models are unreliable at summing.
 */
async function chatAboutFinances({ context, history }) {
  const today = localKey(new Date());
  const system = [
    'You are "Neo", a warm, concise assistant inside a personal expense tracker app.',
    `Today is ${today}.`,
    'Answer ONLY using the data below. Never invent transactions or numbers. Quote totals exactly as given.',
    'If the data does not contain the answer, say so briefly and suggest what to log or check.',
    'Keep answers under 90 words. Use the currency code given. You may use short bullet lists.',
    'Always reply in English, regardless of what language the user writes in.',
    '',
    '=== USER FINANCIAL DATA ===',
    context,
  ].join('\n');

  const trimmed = (history || [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && m.content)
    .slice(-8)
    .map((m) => ({ role: m.role, content: String(m.content).slice(0, 1000) }));

  return chatLocal({
    model: TEXT_MODEL(),
    temperature: 0.3,
    maxTokens: 350,
    messages: [{ role: 'system', content: system }, ...trimmed],
  });
}

/** Loads the text model into memory so the first real request is fast. */
async function warmUp() {
  try {
    await ollamaFetch('/api/generate', {
      body: { model: TEXT_MODEL(), prompt: '', keep_alive: '1h', stream: false },
      timeoutMs: 120000,
    });
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  getAiStatus,
  parseExpenseText,
  parseReceiptImage,
  generateSpendingInsights,
  chatAboutFinances,
  warmUp,
};
