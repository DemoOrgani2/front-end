(function (){
  'use strict';

  var async     = require("async")
    , request   = require("request")
    , endpoints = require("./endpoints")

  // Looks up the links the orders service needs to charge a customer: the customer, their first saved
  // address and their first saved card. address/card are null when the customer has none saved.
  module.exports = function customerLinks(custId, callback) {
    request(endpoints.customersUrl + "/" + encodeURIComponent(custId), function (error, response, body) {
      if (error) {
        return callback(error);
      }
      var links;
      try {
        links = JSON.parse(body)._links;
      } catch (e) {
        return callback(new Error("Could not read customer " + custId));
      }
      if (!links || !links.customer) {
        return callback(new Error("Could not read customer " + custId));
      }
      var result = {customer: links.customer.href, address: null, card: null};
      function first(url, kind, done) {
        request.get(url, function (error, response, body) {
          if (error) {
            return done(error);
          }
          try {
            var list = JSON.parse(body)._embedded[kind];
            if (list && list[0]) {
              result[kind] = list[0]._links.self.href;
            }
          } catch (e) {}
          done();
        });
      }
      async.parallel([
        function (done) { first(links.addresses.href, "address", done); },
        function (done) { first(links.cards.href, "card", done); }
      ], function (err) {
        callback(err, result);
      });
    });
  };
}());
