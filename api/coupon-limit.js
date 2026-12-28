(function (){
  'use strict';

  // Limits coupon attempts (previews and orders placed with a coupon), to slow down guessing codes:
  // per customer, and per client address so new accounts do not reset it. Kept in memory: per front-end process.
  // See rate-limit.js for how the client address is found.
  module.exports = require("./rate-limit").createLimiter(
      {windowMs: 5 * 60 * 1000, perCustomer: 10, perAddress: 30, maxKeys: 10000});
}());
