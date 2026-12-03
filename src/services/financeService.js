const mongoose = require('mongoose');
const Expense = require('../models/Expense');
const User = require('../models/User');
const Budget = require('../models/Budget');
const Goal = require('../models/Goal');
const Recurring = require('../models/Recurring');

const round2 = (n) => Math.round((n || 0) * 100) / 100;
const oid = (id) => new mongoose.Types.ObjectId(id);
const isoDay = (d) => new Date(d).toISOString().slice(0, 10);

function monthStart(offset = 0, base = new Date()) {
  return new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + offset, 1));
}

function monthKey(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function startOfDayUTC(date = new Date()) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function addDays(date, days) {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

function advanceDate(date, frequency) {
  const d = new Date(date);
  if (frequency === 'weekly') {
    d.setUTCDate(d.getUTCDate() + 7);
  } else if (frequency === 'yearly') {
    d.setUTCFullYear(d.getUTCFullYear() + 1);
  } else {
    // monthly: clamp to the last day of the target month (e.g. 31 Jan -> 28 Feb)
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + 1);
    const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, lastDay));
  }
  return d;
}

/** Creates an expense for every recurring item that has come due and moves it forward. */
async function processRecurring(userId) {
  const now = new Date();
  const created = [];
  const due = await Recurring.find({ userId, active: true, nextDate: { $lte: now } });

  for (const item of due) {
    let guard = 0;
    while (item.nextDate <= now && guard < 24) {
      const expense = await Expense.create({
        userId,
        title: item.title,
        amount: item.amount,
        type: item.type,
        category: item.category,
        notes: `Recurring ${item.frequency}`,
        date: item.nextDate,
        source: 'recurring',
      });
      created.push(expense);
      item.nextDate = advanceDate(item.nextDate, item.frequency);
      guard += 1;
    }
    await item.save();
  }
  return created;
}

async function sumByType(userId, start, end) {
  const rows = await Expense.aggregate([
    { $match: { userId: oid(userId), date: { $gte: start, $lt: end } } },
    { $group: { _id: '$type', total: { $sum: '$amount' }, count: { $sum: 1 } } },
  ]);
  const get = (t) => rows.find((r) => r._id === t) || { total: 0, count: 0 };
  return {
    expense: round2(get('expense').total),
    income: round2(get('income').total),
    expenseCount: get('expense').count,
  };
}

async function categoryTotals(userId, start, end) {
  const rows = await Expense.aggregate([
    { $match: { userId: oid(userId), type: 'expense', date: { $gte: start, $lt: end } } },
    { $group: { _id: '$category', total: { $sum: '$amount' }, count: { $sum: 1 } } },
    { $sort: { total: -1 } },
  ]);
  return rows.map((r) => ({ category: r._id, total: round2(r.total), count: r.count }));
}

/** Everything the Insights screen needs in one call. */
async function getOverview(userId, months = 6) {
  const now = new Date();
  const thisMonth = monthStart(0);
  const nextMonth = monthStart(1);
  const prevMonth = monthStart(-1);
  const firstMonth = monthStart(-(months - 1));
  const today = startOfDayUTC(now);
  const weekStart = addDays(today, -6);

  const [trendRows, current, previous, categories, prevCategories, dailyRows, merchants, user] =
    await Promise.all([
      Expense.aggregate([
        { $match: { userId: oid(userId), date: { $gte: firstMonth, $lt: nextMonth } } },
        {
          $group: {
            _id: { m: { $dateToString: { format: '%Y-%m', date: '$date' } }, t: '$type' },
            total: { $sum: '$amount' },
          },
        },
      ]),
      sumByType(userId, thisMonth, nextMonth),
      sumByType(userId, prevMonth, thisMonth),
      categoryTotals(userId, thisMonth, nextMonth),
      categoryTotals(userId, prevMonth, thisMonth),
      Expense.aggregate([
        {
          $match: {
            userId: oid(userId),
            type: 'expense',
            date: { $gte: weekStart, $lt: addDays(today, 1) },
          },
        },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$date' } },
            total: { $sum: '$amount' },
          },
        },
      ]),
      Expense.aggregate([
        {
          $match: {
            userId: oid(userId),
            type: 'expense',
            merchant: { $ne: '' },
            date: { $gte: thisMonth, $lt: nextMonth },
          },
        },
        { $group: { _id: '$merchant', total: { $sum: '$amount' }, count: { $sum: 1 } } },
        { $sort: { total: -1 } },
        { $limit: 5 },
      ]),
      User.findById(userId),
    ]);

  const monthly = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    const key = monthKey(monthStart(-i));
    const find = (t) => trendRows.find((r) => r._id.m === key && r._id.t === t)?.total || 0;
    monthly.push({ month: key, expense: round2(find('expense')), income: round2(find('income')) });
  }

  const daily = [];
  for (let i = 6; i >= 0; i -= 1) {
    const key = isoDay(addDays(today, -i));
    daily.push({ date: key, total: round2(dailyRows.find((r) => r._id === key)?.total || 0) });
  }

  const dayOfMonth = now.getUTCDate();
  const daysInMonth = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)
  ).getUTCDate();
  const dailyAvg = dayOfMonth ? current.expense / dayOfMonth : 0;
  const projected = round2(dailyAvg * daysInMonth);
  const monthlyBudget = user?.monthlyBudget || 0;

  return {
    currency: user?.currency || 'INR',
    monthlyBudget,
    current,
    previous,
    changePct: previous.expense > 0 ? round2(((current.expense - previous.expense) / previous.expense) * 100) : null,
    monthly,
    daily,
    categories,
    prevCategories,
    topMerchants: merchants.map((m) => ({ merchant: m._id, total: round2(m.total), count: m.count })),
    forecast: {
      dailyAverage: round2(dailyAvg),
      projected,
      daysLeft: daysInMonth - dayOfMonth,
      willExceedBudget: monthlyBudget > 0 && projected > monthlyBudget,
    },
  };
}

/** Budgets with how much has been spent against each one this month. */
async function getBudgetsWithSpend(userId) {
  const start = monthStart(0);
  const end = monthStart(1);
  const [budgets, spent] = await Promise.all([
    Budget.find({ userId }).sort({ category: 1 }),
    categoryTotals(userId, start, end),
  ]);
  return budgets.map((b) => {
    const s = spent.find((c) => c.category === b.category)?.total || 0;
    return {
      id: b._id,
      category: b.category,
      limit: b.limit,
      spent: round2(s),
      remaining: round2(b.limit - s),
      percent: b.limit > 0 ? Math.round((s / b.limit) * 100) : 0,
    };
  });
}

/** Plain-text snapshot of the user's finances for the chat assistant. */
async function buildChatContext(userId) {
  const now = new Date();
  const today = startOfDayUTC(now);
  const weekStart = addDays(today, -6);
  const lastWeekStart = addDays(today, -13);
  const thisMonth = monthStart(0);
  const nextMonth = monthStart(1);
  const prevMonth = monthStart(-1);

  const [overview, budgets, goals, recurring, recent, week, lastWeek, weekCats] = await Promise.all([
    getOverview(userId, 3),
    getBudgetsWithSpend(userId),
    Goal.find({ userId }),
    Recurring.find({ userId, active: true }).sort({ nextDate: 1 }).limit(10),
    Expense.find({ userId }).sort({ date: -1, createdAt: -1 }).limit(25),
    sumByType(userId, weekStart, addDays(today, 1)),
    sumByType(userId, lastWeekStart, weekStart),
    categoryTotals(userId, weekStart, addDays(today, 1)),
  ]);

  const cur = overview.currency;
  const fmt = (n) => `${round2(n)} ${cur}`;
  const lines = [];

  lines.push(`Currency: ${cur}. Overall monthly budget: ${overview.monthlyBudget ? fmt(overview.monthlyBudget) : 'not set'}.`);
  lines.push(
    `THIS MONTH (${monthKey(thisMonth)}): spent ${fmt(overview.current.expense)}, income ${fmt(overview.current.income)}, ` +
      `balance ${fmt(overview.current.income - overview.current.expense)}.`
  );
  lines.push(
    `LAST MONTH (${monthKey(prevMonth)}): spent ${fmt(overview.previous.expense)}, income ${fmt(overview.previous.income)}.`
  );
  if (overview.changePct !== null) {
    lines.push(`Spending change vs last month: ${overview.changePct}%.`);
  }
  lines.push(
    `Forecast: average ${fmt(overview.forecast.dailyAverage)}/day, projected month-end spend ${fmt(overview.forecast.projected)}, ${overview.forecast.daysLeft} days left.`
  );
  lines.push(
    `LAST 7 DAYS: spent ${fmt(week.expense)}. PREVIOUS 7 DAYS: spent ${fmt(lastWeek.expense)}.`
  );

  if (weekCats.length) {
    lines.push('Last 7 days by category: ' + weekCats.map((c) => `${c.category} ${fmt(c.total)}`).join('; '));
  }
  if (overview.categories.length) {
    lines.push('This month by category: ' + overview.categories.map((c) => `${c.category} ${fmt(c.total)} (${c.count} txns)`).join('; '));
  }
  if (overview.prevCategories.length) {
    lines.push('Last month by category: ' + overview.prevCategories.map((c) => `${c.category} ${fmt(c.total)}`).join('; '));
  }
  if (overview.topMerchants.length) {
    lines.push('Top merchants this month: ' + overview.topMerchants.map((m) => `${m.merchant} ${fmt(m.total)}`).join('; '));
  }
  if (budgets.length) {
    lines.push(
      'Category budgets this month: ' +
        budgets.map((b) => `${b.category} ${fmt(b.spent)} of ${fmt(b.limit)} (${b.percent}%)`).join('; ')
    );
  }
  if (goals.length) {
    lines.push(
      'Savings goals: ' +
        goals
          .map((g) => `${g.name} ${fmt(g.savedAmount)} of ${fmt(g.targetAmount)}${g.deadline ? ` by ${isoDay(g.deadline)}` : ''}`)
          .join('; ')
    );
  }
  if (recurring.length) {
    lines.push(
      'Upcoming recurring items: ' +
        recurring.map((r) => `${r.title} ${fmt(r.amount)} ${r.frequency}, next ${isoDay(r.nextDate)}`).join('; ')
    );
  }
  if (recent.length) {
    lines.push('Most recent transactions (date | type | category | title | amount):');
    recent.forEach((e) => {
      lines.push(`${isoDay(e.date)} | ${e.type} | ${e.category} | ${e.title} | ${fmt(e.amount)}`);
    });
  } else {
    lines.push('The user has not logged any transactions yet.');
  }

  return lines.join('\n');
}

/**
 * Plain-language facts for the one-shot "AI insight" card. The numbers are computed here;
 * the model only phrases them, because small models are unreliable at reading raw data.
 */
async function buildInsightFacts(userId) {
  const o = await getOverview(userId, 2);
  const budgets = await getBudgetsWithSpend(userId);
  const cur = o.currency;
  const fmt = (n) => `${round2(n)} ${cur}`;
  const facts = [];

  const spent = o.current.expense;
  let line = `You have spent ${fmt(spent)} so far this month.`;
  if (o.previous.expense > 0 && o.changePct !== null) {
    const dir = spent >= o.previous.expense ? 'more' : 'less';
    line += ` Last month's total was ${fmt(o.previous.expense)}, so this month is ${Math.abs(o.changePct)}% ${dir}.`;
  }
  facts.push(line);

  if (o.categories.length) {
    const top = o.categories[0];
    const rest = o.categories
      .slice(1, 3)
      .map((c) => `${c.category} ${fmt(c.total)}`)
      .join(', ');
    facts.push(
      `The biggest category is ${top.category} at ${fmt(top.total)} (${Math.round((top.total / spent) * 100)}% of spending)` +
        (rest ? `, followed by ${rest}.` : '.')
    );
  }

  if (o.monthlyBudget > 0) {
    const pct = Math.round((spent / o.monthlyBudget) * 100);
    const verdict = o.forecast.willExceedBudget ? 'which is OVER the budget' : 'which is within the budget';
    facts.push(
      `Your overall monthly budget is ${fmt(o.monthlyBudget)} and ${pct}% of it is used. ` +
        `At the current pace the month will end at about ${fmt(o.forecast.projected)}, ${verdict}.`
    );
  } else {
    facts.push(`At the current pace the month will end at about ${fmt(o.forecast.projected)}.`);
  }

  budgets.forEach((b) => {
    facts.push(
      b.percent >= 100
        ? `Your ${b.category} budget of ${fmt(b.limit)} is exceeded by ${fmt(-b.remaining)}.`
        : `Your ${b.category} budget of ${fmt(b.limit)} is ${b.percent}% used with ${fmt(b.remaining)} left.`
    );
  });

  return { facts, spent, topCategory: o.categories[0]?.category || null };
}


module.exports = {
  advanceDate,
  processRecurring,
  getOverview,
  getBudgetsWithSpend,
  buildChatContext,
  buildInsightFacts,
  monthStart,
  round2,
};
