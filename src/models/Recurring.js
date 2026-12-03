const mongoose = require('mongoose');
const { CATEGORIES } = require('./Expense');

const FREQUENCIES = ['weekly', 'monthly', 'yearly'];

const recurringSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    amount: { type: Number, required: true, min: 0.01 },
    type: { type: String, enum: ['expense', 'income'], default: 'expense' },
    category: { type: String, enum: CATEGORIES, default: 'Bills' },
    frequency: { type: String, enum: FREQUENCIES, default: 'monthly' },
    nextDate: { type: Date, required: true, index: true },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Recurring', recurringSchema);
module.exports.FREQUENCIES = FREQUENCIES;
