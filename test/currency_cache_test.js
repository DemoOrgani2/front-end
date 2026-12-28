// node test/currency_cache_test.js -- the rates cache (api/currencies): fresh, stale (served at once, one background
// refresh), orders down (backoff). Uses stand-ins for request, express and the endpoints.
var Module = require('module'), assert = require('assert');
var calls = 0, mode = 'up', pending = [];
var fakeRequest = function (opts, cb) {
  calls++;
  var reply = function () {
    if (mode === 'up') cb(null, {statusCode: 200}, {base: 'USD', currencies: [{code: 'USD', rate: '1'}, {code: 'EUR', rate: '0.9' + calls}]});
    else cb(new Error('ECONNREFUSED'));
  };
  mode === 'slow' ? pending.push(reply) : reply();
};
var fakeExpress = function () { return {get: function () {}, post: function () {}}; };
var orig = Module._load;
Module._load = function (name) {
  if (name === 'request') return fakeRequest;
  if (name === 'express') return fakeExpress;
  if (name === '../endpoints') return {ordersUrl: 'http://orders'};
  return orig.apply(this, arguments);
};
var currencies = require('../api/currencies/index.js');
var realNow = Date.now, t = realNow(); Date.now = function () { return t; };
var got = [];
currencies.load(function (c) { got.push(c.currencies[1].rate); });
assert.equal(calls, 1); assert.equal(got[0], '0.91');
currencies.load(function (c) { got.push(c.currencies[1].rate); });
assert.equal(calls, 1, 'fresh: served from cache');
t += 61000; mode = 'slow';
var answered = 0;
for (var i = 0; i < 5; i++) currencies.load(function (c) { answered++; assert.equal(c.currencies[1].rate, '0.91'); });
assert.equal(answered, 5, 'stale: everyone served at once from the cache');
assert.equal(calls, 2, 'stale: one background refresh, not one per request');
mode = 'down'; pending.forEach(function (r) { r(); }); pending = [];
t += 1000;
for (var j = 0; j < 5; j++) currencies.load(function () {});
assert.equal(calls, 2, 'after a failure: no new attempt during the backoff');
t += 31000; mode = 'up';
currencies.load(function () {});
assert.equal(calls, 3, 'after the backoff: tried again');
currencies.load(function (c) { assert.equal(c.currencies[1].rate, '0.93'); });
console.log('cache-test ok: ' + calls + ' calls to orders');
