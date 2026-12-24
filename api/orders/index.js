(function (){
  'use strict';

  var async     = require("async")
    , express   = require("express")
    , request   = require("request")
    , endpoints = require("../endpoints")
    , helpers   = require("../../helpers")
    , app       = express()

  app.get("/orders", function (req, res, next) {
    console.log("Request received with body: " + JSON.stringify(req.body));
    var logged_in = req.cookies.logged_in;
    if (!logged_in) {
      throw new Error("User not logged in.");
      return
    }

    var custId = req.session.customerId;
    async.waterfall([
        function (callback) {
          request(endpoints.ordersUrl + "/orders/search/customerId?sort=date&custId=" + custId, function (error, response, body) {
            if (error) {
              return callback(error);
            }
            console.log("Received response: " + JSON.stringify(body));
            if (response.statusCode == 404) {
              console.log("No orders found for user: " + custId);
              return callback(null, []);
            }
            callback(null, JSON.parse(body)._embedded.customerOrders);
          });
        }
    ],
    function (err, result) {
      if (err) {
        return next(err);
      }
      helpers.respondStatusBody(res, 201, JSON.stringify(result));
    });
  });

  // One order, for the logged-in customer who placed it. Only /orders/<24 hex chars> is forwarded: the
  // orders service has other endpoints (coupon admin, search across customers) that must not be reachable
  // from the browser, and forwarding raw paths let "/orders/..;/<anything>" escape to them.
  var ORDER_ID = /^[a-f0-9]{24}$/;
  app.get("/orders/:id", function (req, res, next) {
    var id = req.params.id;
    if (!ORDER_ID.test(id) || req.originalUrl.split("?")[0] !== "/orders/" + id) {
      return helpers.respondStatusBody(res, 404, JSON.stringify({message: "Order not found."}));
    }
    var custId = req.session.customerId;
    if (!req.cookies.logged_in || !custId) {
      return helpers.respondStatusBody(res, 401, JSON.stringify({message: "Log in to see your orders."}));
    }
    request(endpoints.ordersUrl + "/orders/" + id, function (error, response, body) {
      if (error) {
        return next(error);
      }
      var order = null;
      try {
        order = response.statusCode === 200 ? JSON.parse(body) : null;
      } catch (e) {}
      // Someone else's order is reported exactly like a missing one.
      if (!order || order.customerId !== custId) {
        return helpers.respondStatusBody(res, 404, JSON.stringify({message: "Order not found."}));
      }
      res.setHeader("Content-Type", "application/json");
      helpers.respondStatusBody(res, 200, JSON.stringify(order));
    });
  });

  app.get("/orders/*", function (req, res) {
    helpers.respondStatusBody(res, 404, JSON.stringify({message: "Order not found."}));
  });

  app.post("/orders", function(req, res, next) {
    console.log("Request received with body: " + JSON.stringify(req.body));
    var logged_in = req.cookies.logged_in;
    if (!logged_in) {
      throw new Error("User not logged in.");
      return
    }

    var custId = req.session.customerId;
    var coupon = (req.body && typeof req.body.coupon === "string") ? req.body.coupon.trim() : "";
    if (coupon.length > 32) {
      return helpers.respondStatusBody(res, 406, JSON.stringify({message: "Coupon code is too long."}));
    }

    async.waterfall([
        function (callback) {
          request(endpoints.customersUrl + "/" + custId, function (error, response, body) {
            if (error || body.status_code === 500) {
              callback(error);
              return;
            }
            console.log("Received response: " + JSON.stringify(body));
            var jsonBody = JSON.parse(body);
            var customerlink = jsonBody._links.customer.href;
            var addressLink = jsonBody._links.addresses.href;
            var cardLink = jsonBody._links.cards.href;
            var order = {
              "customer": customerlink,
              "address": null,
              "card": null,
              "items": endpoints.cartsUrl + "/" + custId + "/items"
            };
            if (coupon) {
              order.coupon = coupon;
            }
            callback(null, order, addressLink, cardLink);
          });
        },
        function (order, addressLink, cardLink, callback) {
          async.parallel([
              function (callback) {
                console.log("GET Request to: " + addressLink);
                request.get(addressLink, function (error, response, body) {
                  if (error) {
                    callback(error);
                    return;
                  }
                  console.log("Received response: " + JSON.stringify(body));
                  var jsonBody = JSON.parse(body);
                  if (jsonBody.status_code !== 500 && jsonBody._embedded.address[0] != null) {
                    order.address = jsonBody._embedded.address[0]._links.self.href;
                  }
                  callback();
                });
              },
              function (callback) {
                console.log("GET Request to: " + cardLink);
                request.get(cardLink, function (error, response, body) {
                  if (error) {
                    callback(error);
                    return;
                  }
                  console.log("Received response: " + JSON.stringify(body));
                  var jsonBody = JSON.parse(body);
                  if (jsonBody.status_code !== 500 && jsonBody._embedded.card[0] != null) {
                    order.card = jsonBody._embedded.card[0]._links.self.href;
                  }
                  callback();
                });
              }
          ], function (err, result) {
            if (err) {
              callback(err);
              return;
            }
            console.log(result);
            callback(null, order);
          });
        },
        function (order, callback) {
          var options = {
            uri: endpoints.ordersUrl + '/orders',
            method: 'POST',
            json: true,
            body: order
          };
          console.log("Posting Order: " + JSON.stringify(order));
          request(options, function (error, response, body) {
            if (error) {
              return callback(error);
            }
            console.log("Order response status: " + response.statusCode);
            if (response.statusCode >= 400) {
              // Pass on only the message (e.g. "Coupon X is not valid."), never exception or path details.
              var message = (body && typeof body.message === "string") ? body.message : "Unable to place the order.";
              return callback(null, response.statusCode, {message: message});
            }
            callback(null, response.statusCode, body);
          });
        }
    ],
    function (err, status, result) {
      if (err) {
        return next(err);
      }
      helpers.respondStatusBody(res, status, JSON.stringify(result));
    });
  });

  // Preview a coupon against the current cart. The subtotal is computed here from the carts service
  // (the same source the orders service prices from), never taken from the browser.
  // Simple per-customer limit on coupon checks, to slow down guessing codes.
  var COUPON_CHECKS_PER_WINDOW = 10, COUPON_WINDOW_MS = 5 * 60 * 1000;
  var couponChecks = {};
  function tooManyCouponChecks(custId) {
    var now = Date.now();
    var entry = couponChecks[custId];
    if (!entry || now - entry.start > COUPON_WINDOW_MS) {
      entry = couponChecks[custId] = {start: now, count: 0};
    }
    entry.count++;
    if (Object.keys(couponChecks).length > 10000) { // keep memory bounded
      Object.keys(couponChecks).forEach(function (k) {
        if (now - couponChecks[k].start > COUPON_WINDOW_MS) delete couponChecks[k];
      });
    }
    return entry.count > COUPON_CHECKS_PER_WINDOW;
  }
  function couponReply(res, status, body) {
    res.setHeader("Content-Type", "application/json");
    helpers.respondStatusBody(res, status, JSON.stringify(body));
  }

  app.get("/coupons/:code", function (req, res, next) {
    var custId = req.session.customerId;
    if (!req.cookies.logged_in || !custId) {
      return couponReply(res, 401, {valid: false, discount: 0, message: "Log in to use a coupon."});
    }
    if (tooManyCouponChecks(custId)) {
      return couponReply(res, 429, {valid: false, discount: 0, message: "Too many coupon attempts. Please wait a few minutes."});
    }
    var code = (req.params.code || "").trim();
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(code)) {
      return couponReply(res, 200, {valid: false, discount: 0, message: "Coupon code is not valid."});
    }
    async.waterfall([
        function (callback) {
          request(endpoints.cartsUrl + "/" + custId + "/items", function (error, response, body) {
            if (error) {
              return callback(error);
            }
            var items = [];
            try {
              items = JSON.parse(body) || [];
            } catch (e) {
              return callback(new Error("Could not read cart."));
            }
            var cents = items.reduce(function (sum, item) {
              return sum + Math.round(item.unitPrice * 100) * item.quantity;
            }, 0);
            callback(null, (cents / 100).toFixed(2));
          });
        },
        function (subtotal, callback) {
          var url = endpoints.ordersUrl + "/coupons/" + encodeURIComponent(code) + "/validate?subtotal=" + subtotal
              + "&customerId=" + encodeURIComponent(custId);
          request(url, function (error, response, body) {
            if (error) {
              return callback(error);
            }
            callback(null, response.statusCode, body);
          });
        }
    ],
    function (err, status, body) {
      var result = null;
      try {
        result = (!err && status === 200) ? JSON.parse(body) : null;
      } catch (e) {}
      if (!result || typeof result.valid !== "boolean") {
        console.log("Coupon check failed: " + (err ? err.message : "status " + status));
        return couponReply(res, 502, {valid: false, discount: 0, message: "Could not check the coupon right now."});
      }
      couponReply(res, 200, {
        code: result.code, valid: result.valid, type: result.type, value: result.value,
        subtotal: result.subtotal, discount: result.discount, memberDiscount: result.memberDiscount,
        message: result.message
      });
    });
  });

  module.exports = app;
}());
