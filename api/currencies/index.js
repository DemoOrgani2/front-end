(function () {
  'use strict';

  // The currencies the shop sells in and their rates, from the orders service (which prices orders with them).
  // Kept for a minute. Pages load them as a script (/currencies.js) before any of their own code runs, so every
  // price is converted with the same rates orders will charge. If orders cannot be reached and nothing is cached,
  // only US dollars are offered.
  var express = require("express")
    , request = require("request")
    , endpoints = require("../endpoints")
    , app = express();

  var TTL_MS = 60 * 1000;          // rates are refreshed this often...
  var RETRY_MS = 30 * 1000;        // ...and, after a failed refresh, not tried again before this
  var INTERNAL_TOKEN = process.env.INTERNAL_API_TOKEN || "";
  var COOKIE = {path: "/", maxAge: 365 * 24 * 3600 * 1000, sameSite: "lax"};
  var FALLBACK = {base: "USD", currencies: [{code: "USD", rate: "1"}]};
  var cached = null, cachedAt = 0, failedAt = 0, inFlight = null;

  function valid(body) {
    return body && body.base === "USD" && Array.isArray(body.currencies) && body.currencies.every(function (c) {
      return c && /^[A-Z]{3}$/.test(c.code) && /^\d+(\.\d{1,6})?$/.test(c.rate);
    });
  }

  // One request to orders at a time; everyone waiting for it gets its result.
  function refresh(done) {
    if (inFlight) {
      return inFlight.push(done);
    }
    inFlight = [done];
    request({uri: endpoints.ordersUrl + "/currencies", json: true, timeout: 2000}, function (error, response, body) {
      if (!error && response.statusCode === 200 && valid(body)) {
        cached = {base: body.base, currencies: body.currencies.map(function (c) { return {code: c.code, rate: c.rate}; })};
        cachedAt = Date.now();
        failedAt = 0;
      } else {
        failedAt = Date.now();
        console.log("Currencies not loaded from orders: " + (error ? error.message : "status " + (response && response.statusCode)));
      }
      var waiting = inFlight;
      inFlight = null;
      waiting.forEach(function (cb) { cb(cached || FALLBACK); });
    });
  }

  // The rates: from the cache at once when there are any (refreshed in the background once stale), so pages never
  // wait on orders. Only the very first load waits; if orders is down then, US dollars only, and orders is not asked
  // again for RETRY_MS.
  function get(callback) {
    var now = Date.now();
    var stale = now - cachedAt >= TTL_MS;
    var backingOff = failedAt && now - failedAt < RETRY_MS;
    if (cached) {
      if (stale && !backingOff && !inFlight) {
        refresh(function () {});
      }
      return callback(cached);
    }
    if (backingOff) {
      return callback(FALLBACK);
    }
    refresh(callback);
  }

  // Back to US dollars (the chosen currency is no longer offered).
  function resetCookie(res) {
    res.cookie("currency", "USD", COOKIE);
  }

  // The rate for code, or null if it is not offered.
  function rateOf(config, code) {
    for (var i = 0; i < config.currencies.length; i++) {
      if (config.currencies[i].code === code) {
        return config.currencies[i].rate;
      }
    }
    return null;
  }

  // The shopper's currency: the "currency" cookie if it is offered, otherwise USD. Returns null for a cookie naming
  // a currency that is not offered (callers refuse the request rather than price it in another currency).
  function chosen(req, config) {
    var code = req.cookies && req.cookies.currency;
    if (!code) {
      return "USD";
    }
    return rateOf(config, code) ? code : null;
  }

  app.get("/currencies.js", function (req, res) {
    get(function (config) {
      // Every page loads this first: a cookie naming a withdrawn currency goes back to US dollars here, so the
      // pages, the basket and checkout all agree.
      if (chosen(req, config) === null) {
        resetCookie(res);
      }
      res.setHeader("Content-Type", "application/javascript; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache");
      res.end("window.SHOP_CURRENCIES = " + JSON.stringify(config).replace(/</g, "\\u003c") + ";\n");
    });
  });

  app.get("/currencies", function (req, res) {
    get(function (config) {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(config));
    });
  });

  // The shopper picks a currency: remembered in the "currency" cookie, and for a logged-in customer also with their
  // account (in orders), so it follows them to other devices. Only a currency on offer is accepted.
  app.post("/currency", function (req, res) {
    if (req.get("X-Requested-With") !== "XMLHttpRequest") {
      return res.status(403).json({message: "Request not allowed."});
    }
    var code = req.body && typeof req.body.currency === "string" ? req.body.currency : "";
    get(function (config) {
      if (!rateOf(config, code)) {
        return res.status(400).json({message: "That currency is not available."});
      }
      res.cookie("currency", code, COOKIE);
      var custId = req.session && req.session.customerId;
      if (!req.cookies.logged_in || !custId || !INTERNAL_TOKEN) {
        return res.json({currency: code, saved: false});
      }
      request({uri: endpoints.ordersUrl + "/preferences/" + encodeURIComponent(custId), method: "PUT", json: true,
          body: {currency: code}, headers: {"X-Internal-Token": INTERNAL_TOKEN}, timeout: 3000}, function (error, response) {
        var saved = !error && response.statusCode === 200;
        if (!saved) {
          console.log("Currency preference not saved: " + (error ? error.message : "status " + response.statusCode));
        }
        res.json({currency: code, saved: saved});
      });
    });
  });

  // At login: the currency saved with the customer's account, if any (callback gets null otherwise).
  function savedFor(custId, callback) {
    if (!INTERNAL_TOKEN || !custId) {
      return callback(null);
    }
    request({uri: endpoints.ordersUrl + "/preferences/" + encodeURIComponent(custId), json: true,
        headers: {"X-Internal-Token": INTERNAL_TOKEN}, timeout: 2000}, function (error, response, body) {
      var code = !error && response.statusCode === 200 && body && typeof body.currency === "string" ? body.currency : null;
      if (!code) {
        return callback(null);
      }
      get(function (config) {
        callback(rateOf(config, code) ? code : null);
      });
    });
  }

  module.exports = app;
  module.exports.savedFor = savedFor;
  module.exports.cookieOptions = COOKIE;
  module.exports.resetCookie = resetCookie;
  // Next request refreshes the rates (orders has just said they changed).
  module.exports.invalidate = function () { cachedAt = 0; failedAt = 0; };
  // Not "get": module.exports is the express app, whose own app.get must not be replaced.
  module.exports.load = get;
  module.exports.rateOf = rateOf;
  module.exports.chosen = chosen;
}());
