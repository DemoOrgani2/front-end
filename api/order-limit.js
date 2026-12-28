(function (){
  'use strict';

  // Limits order attempts per customer and per client address. Each attempt holds stock while its payment is
  // being taken, so unlimited attempts (that are then declined) could keep socks looking sold out for everyone.
  // Kept in memory: per front-end process. See rate-limit.js for how the client address is found.
  module.exports = require("./rate-limit").createLimiter(
      {windowMs: 5 * 60 * 1000, perCustomer: 10, perAddress: 30, maxKeys: 10000});
}());
