'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const runtime = fs.readFileSync(path.join(__dirname, '../scripts/guest-financial-insights.txt'), 'utf8');
const beforeUI = runtime.indexOf("  document.addEventListener('DOMContentLoaded'");
assert.ok(beforeUI > 0);
const {insightsRows, insightsComparison} = vm.runInNewContext(
  runtime.slice(0, beforeUI) + 'return {insightsRows, insightsComparison}; })()'
);
const details = fs.readFileSync(path.join(__dirname, '../scripts/guest-insights-detail.txt'), 'utf8');
const {guestInsightGroups, guestShiftMinutes, guestInsightCSV} = vm.runInNewContext(
  details + ';({guestInsightGroups, guestShiftMinutes, guestInsightCSV})'
);

const paycheck = (id, date, amount, status = 'received', name = 'Employer') => ({id, date, amount, status, name});
const manual = (id, date, amount, type = 'expense', name = 'Groceries') => ({id, date, amount, type, name});

test('received cash uses explicit reconciliation links and ignores tax and schedule-only history', () => {
  const budget = {
    paychecks: [paycheck('p', '2026-05-03', 500), paycheck('p', '2026-05-03', 500),
      {...paycheck('tax', '2026-05-03', 500), taxOnly: true},
      paycheck('e', '2026-05-22', 600, 'actual'), paycheck('q', '2026-05-24', 700, 'potential')],
    taxHistory: [paycheck('h', '2026-05-03', 200)],
    taxFreelance: [{date:'2026-05-03',gross: 500,expenses: 25}],
    bills: [{id:'b', amount: 80}], paidOccurrences: ['b|2026-05-04'],
    manualTransactions: [{...manual('m', '2026-05-03', 500, 'income', ' employer '),paycheckId:'p'},
      manual('m2', '2026-05-03', 500, 'income', 'Employer'),
      manual('b', '2026-05-04', 80), manual('b', '2026-05-04', 80),
      {...manual('transfer','2026-05-04', 200), category:'Transfer'},
      manual('invalid', '2026-05-35', 200)]
  };
  const original = JSON.stringify(budget);
  const result = insightsComparison(insightsRows(budget), '2026-05', '2026-06-07');
  assert.equal(result.totals.income, 100000);
  assert.equal(result.totals.expense, 8000);
  assert.equal(result.totals.remaining, 92000);
  assert.equal(result.totals.savingsRate, .92);
  assert.equal(result.totals.expected, 60000);
  assert.equal(result.totals.potential, 70000);
  assert.equal(JSON.stringify(budget), original);
});

test('an incomplete month compares the same elapsed days and excludes future actuals', () => {
  const rows = insightsRows({
    paychecks: [paycheck('a','2026-04-05', 1000), paycheck('b','2026-04-25', 800),
      paycheck('c','2026-05-05', 1200), paycheck('d','2026-05-25', 900),
      paycheck('e','2026-05-21', 400,'actual')],
    manualTransactions:[manual('a','2026-04-09', 250), manual('b','2026-04-18', 100), manual('c','2026-05-09', 100)]
  });
  const result = insightsComparison(rows, '2026-05', '2026-05-10');
  assert.equal(result.comparableDay, 10);
  assert.equal(result.totals.income, 120000);
  assert.equal(result.totals.expected, 40000);
  assert.deepEqual({...result.income}, {cents:20000, percent:.2});
  assert.deepEqual({...result.expense}, {cents:-15000, percent:-.6});
});

test('February clamps the comparison window, and completed months use the entire prior month', () => {
  const rows = insightsRows({paychecks:[paycheck('a','2024-02-29', 500),
    paycheck('b','2024-03-29', 600), paycheck('c','2024-03-30', 200)]});
  const partial = insightsComparison(rows, '2024-03', '2024-03-30');
  assert.equal(partial.comparableDay,29);
  assert.equal(partial.totals.income,80000);
  assert.equal(partial.income.cents,10000);
  const full = insightsComparison(rows, '2024-03', '2024-04-01');
  assert.equal(full.income.cents,30000);
});

test('missing history and expenses remain unknown rather than creating a zero or savings rate', () => {
  const rows = insightsRows({paychecks:[paycheck('a','2026-01-06', 500)]});
  const x = insightsComparison(rows, '2026-01', '2026-02-02');
  assert.equal(x.previous,'2025-12');
  assert.equal(x.income,null);
  assert.equal(x.totals.expense,null);
  assert.equal(x.totals.remaining,null);
  assert.equal(x.totals.savingsRate,null);
});

test('recorded spending distinguishes positive, zero, and negative remaining income', () => {
  for (const [expense, remaining, rate] of [[300, 20000, .4], [500, 0, 0], [750, -25000, -.5]]) {
    const rows = insightsRows({
      paychecks: [paycheck('received', '2026-05-03', 500), paycheck('expected', '2026-05-22', 900, 'actual')],
      manualTransactions: [manual('expense', '2026-05-04', expense)]
    });
    const {totals, income, expense: expenseChange} = insightsComparison(rows, '2026-05', '2026-05-10');
    assert.equal(totals.remaining, remaining);
    assert.equal(totals.savingsRate, rate);
    assert.equal(totals.expected, 90000);
    assert.equal(income, null);
    assert.equal(expenseChange, null);
  }
});

test('detail views reuse recorded cash and keep incomplete and uncategorized history explicit', () => {
  const rows = insightsRows({
    paychecks:[paycheck('a','2026-05-05',100),paycheck('b','2026-05-20',500),
      paycheck('c','2026-04-02',150),paycheck('d','2025-12-30',800)],
    manualTransactions:[{...manual('e','2026-04-08',10),category:'Food'},
      {...manual('f','2026-05-05',15),category:'Food'},manual('g','2026-05-05',25)]
  });
  const result = guestInsightGroups(rows,'2026','2026-05','2026-05-10');
  assert.equal(result.employers.get('Employer'),10000);
  assert.equal(result.spending.get('Uncategorized'),2500);
  assert.equal(result.trend.get('2026-04').get('Food'),1000);
  assert.equal(result.annualEmployers.get('Employer'),25000);
  assert.equal(result.annual.remaining,20000);
});

test('shift duration supports overnight work, validates breaks and rejects invalid times', () => {
  assert.equal(guestShiftMinutes('09:00','17:00',30),450);
  assert.equal(guestShiftMinutes('22:00','06:00',30),450);
  assert.equal(guestShiftMinutes('09:00','09:00',0),null);
  assert.equal(guestShiftMinutes('01:00','02:00',60),null);
  assert.equal(guestShiftMinutes('24:01','06:00',0),null);
});

test('financial CSV preserves negative amounts and prevents spreadsheet formula execution', () => {
  const csv = guestInsightCSV([['=1+1','Say "hi", today',-45,null]]);
  assert.equal(csv, '"\'=1+1","Say ""hi"", today",-45,');
});
