(function (){
  'use strict';

  // Limits coupon attempts (previews and orders placed with a coupon), to slow down guessing codes:
  // per customer, and per client address so new accounts do not reset it. Kept in memory: per front-end process.
  var WINDOW_MS = 5 * 60 * 1000, PER_CUSTOMER = 10, PER_ADDRESS = 30, MAX_KEYS = 10000;
  var counts = {};

  // The edge router (Traefik) appends the address it saw to X-Forwarded-For; earlier entries come from the client
  // and could be forged, so use the last one.
  function clientAddress(req) {
    var forwarded = req.get("X-Forwarded-For");
    if (forwarded) {
      return forwarded.split(",").pop().trim();
    }
    return (req.connection && req.connection.remoteAddress) || "unknown";
  }

  function hit(key, limit, now) {
    var entry = counts[key];
    if (!entry || now - entry.start > WINDOW_MS) {
      entry = counts[key] = {start: now, count: 0};
    }
    entry.count++;
    return entry.count > limit;
  }

  // Counts one attempt; true if the customer or their address is over the limit.
  module.exports = function tooManyCouponAttempts(req, custId) {
    var now = Date.now();
    if (Object.keys(counts).length > MAX_KEYS) { // keep memory bounded
      Object.keys(counts).forEach(function (k) {
        if (now - counts[k].start > WINDOW_MS) delete counts[k];
      });
    }
    var byCustomer = hit("c:" + custId, PER_CUSTOMER, now);
    var byAddress = hit("a:" + clientAddress(req), PER_ADDRESS, now);
    return byCustomer || byAddress;
  };
}());
