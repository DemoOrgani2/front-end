// node test/currency_test.js -- the same cases as the orders service's UnitCurrencyService: both sides must give
// the same cents.
var assert = require("assert");
var Currency = require("../public/js/currency.js");

var CASES = [
  ["7.99", "0.92", "7.35"], ["4.99", "0.92", "4.59"], ["15.00", "0.79", "11.85"],
  ["12.99", "83.5", "1084.67"], ["5.00", "83.5", "417.50"], ["0.01", "0.79", "0.01"],
  ["99.99", "0.925", "92.49"], ["0.10", "0.85", "0.09"], ["1.15", "1.5", "1.73"],
  ["0.05", "0.1", "0.01"], ["0.03", "0.5", "0.02"], ["20.00", "1", "20.00"], ["17.15", "83.5", "1432.03"]
];
CASES.forEach(function (c) {
  assert.strictEqual(Currency.convert(c[0], c[1]).toFixed(2), c[2], c[0] + " at " + c[1]);
});

// Large amounts stay exact: $99,999.99 at the largest rate orders accepts.
assert.strictEqual(Currency.convertCents(9999999, "999999.999999"), 9999998999990); // checked with exact integer arithmetic in Python

assert.throws(function () { Currency.convert(1, "1e3"); });
assert.throws(function () { Currency.convert(1, "0.1234567"); });

assert.strictEqual(Currency.symbol("INR"), "\u20b9");

// Loyalty: the same cases as orders' UnitLoyalty.rules.
assert.strictEqual(Currency.pointsEarned(1999, "1"), 19);
assert.strictEqual(Currency.pointsEarned(1839, "0.92"), 19);
assert.strictEqual(Currency.pointsEarned(1840, "0.92"), 20);
assert.strictEqual(Currency.pointsEarned(108467, "83.5"), 12);
assert.strictEqual(Currency.pointsEarned(99, "1"), 0);
assert.strictEqual(Currency.pointsValueCents(250, "1"), 250);
assert.strictEqual(Currency.pointsValueCents(250, "0.92"), 230);
assert.strictEqual(Currency.pointsValueCents(250, "83.5"), 20875);
assert.strictEqual(Currency.pointsValueCents(1, "0.79"), 1);
assert.strictEqual(Currency.maxPoints(1000, "1", 250), 250);
assert.strictEqual(Currency.maxPoints(1000, "1", 5000), 1000);
assert.strictEqual(Currency.pointsValueCents(1087, "0.92"), 1000);
assert.strictEqual(Currency.pointsValueCents(1088, "0.92"), 1001);
assert.strictEqual(Currency.maxPoints(1000, "0.92", 5000), 1087);
assert.strictEqual(Currency.maxPoints(1000, "0.92", 1086), 1086);
assert.strictEqual(Currency.maxPoints(0, "1", 100), 0);
// Configured rules (same cases as UnitLoyalty.rulesCanBeConfiguredAndOrdersKeepTheirs): 2 per dollar, 5 cents each.
assert.strictEqual(Currency.pointsEarned(2200, "1", 2), 44);
assert.strictEqual(Currency.pointsValueCents(100, "1", 5), 500);
assert.strictEqual(Currency.pointsValueCents(100, "0.92", 5), 460);
assert.strictEqual(Currency.maxPoints(1000, "1", 5000, 5), 200);
console.log("currency_test: " + CASES.length + " cases ok");
