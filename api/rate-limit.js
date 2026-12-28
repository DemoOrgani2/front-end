(function () {
  'use strict';

  var dns = require("dns");

  // Requests reach front-end through the edge router (Traefik), which appends the address it saw to
  // X-Forwarded-For. Only a request that comes from the edge router can say who the client is: anyone else could put
  // any address there, so for them the connection's own address is used. The router's addresses are looked up by
  // name (TRUSTED_PROXY_HOST, default "edge-router") and refreshed every minute, as container addresses change.
  var TRUSTED_PROXY_HOST = process.env.TRUSTED_PROXY_HOST === undefined ? "edge-router" : process.env.TRUSTED_PROXY_HOST;
  var trusted = {};

  function normalise(address) {
    return String(address || "").replace(/^::ffff:/, "");
  }

  function refreshTrusted() {
    if (!TRUSTED_PROXY_HOST) {
      trusted = {};
      return;
    }
    dns.lookup(TRUSTED_PROXY_HOST, {all: true}, function (err, addresses) {
      if (err) {
        return; // keep the last known addresses
      }
      var next = {};
      addresses.forEach(function (a) { next[normalise(a.address)] = true; });
      trusted = next;
    });
  }
  refreshTrusted();
  setInterval(refreshTrusted, 60 * 1000).unref();

  function clientAddress(req) {
    var peer = normalise(req.connection && req.connection.remoteAddress);
    var forwarded = req.get("X-Forwarded-For");
    if (forwarded && trusted[peer]) {
      // Earlier entries come from the client and could be forged: the last is the one the router saw.
      return forwarded.split(",").pop().trim();
    }
    return peer || "unknown";
  }

  // A limiter counting attempts per customer and per client address in a fixed window. At most maxKeys entries are
  // kept: past that the oldest are dropped, so memory stays bounded whatever the callers send.
  function createLimiter(options) {
    var windowMs = options.windowMs, maxKeys = options.maxKeys;
    var counts = new Map(); // insertion order = age of the window

    function hit(key, limit, now) {
      var entry = counts.get(key);
      if (!entry || now - entry.start > windowMs) {
        counts.delete(key);
        entry = {start: now, count: 0};
        counts.set(key, entry);
      }
      entry.count++;
      return entry.count > limit;
    }

    function trim(now) {
      var it = counts.keys();
      while (counts.size > maxKeys) {
        counts.delete(it.next().value);
      }
      // Also drop expired windows from the front (oldest first).
      for (var k of counts.keys()) {
        if (now - counts.get(k).start <= windowMs) break;
        counts.delete(k);
      }
    }

    // Counts one attempt; true if the customer or their address is over the limit.
    return function tooMany(req, custId) {
      var now = Date.now();
      var byCustomer = hit("c:" + custId, options.perCustomer, now);
      var byAddress = hit("a:" + clientAddress(req), options.perAddress, now);
      trim(now);
      return byCustomer || byAddress;
    };
  }

  module.exports = {createLimiter: createLimiter, clientAddress: clientAddress, _setTrusted: function (t) { trusted = t; }};
}());
