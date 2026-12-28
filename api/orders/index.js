(function (){
  'use strict';

  var async     = require("async")
    , express   = require("express")
    , request   = require("request")
    , endpoints = require("../endpoints")
    , helpers   = require("../../helpers")
    , tooManyCouponAttempts = require("../coupon-limit")
    , tooManyOrderAttempts = require("../order-limit")
    , customerOrderView = require("./view")
    , currencies = require("../currencies")
    , Currency = require("../../public/js/currency.js")
    , app       = express()

  // Buy now: one sock bought on its own, without the cart (which is left exactly as it is).
  var MAX_PER_ITEM = parseInt(process.env.ORDER_MAX_QUANTITY_PER_ITEM, 10) || 20;
  var SOCK_ID = /^[A-Za-z0-9-]{1,40}$/;
  // Coupon preview for a buy-now sock the catalogue does not have (or has no price for).
  var SOCK_UNAVAILABLE = new Error("Sock not available");

  // {itemId, quantity} if the request names a valid buy-now line, null if it names none, or an error message.
  function buyNowLine(itemId, quantity) {
    if (itemId === undefined || itemId === null || itemId === "") {
      return null;
    }
    if (typeof itemId !== "string" || !SOCK_ID.test(itemId)) {
      return {error: "That sock is not available."};
    }
    var q = Number(quantity);
    if (!(Math.floor(q) === q && q >= 1)) {
      return {error: "Please choose a quantity of at least 1."};
    }
    if (q > MAX_PER_ITEM) {
      return {error: "You can order at most " + MAX_PER_ITEM + " of each sock."};
    }
    return {itemId: itemId, quantity: q};
  }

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
          // Orders only lets the shop (internal token) or administrators read orders.
          request({uri: endpoints.ordersUrl + "/orders/search/customerId?sort=date&custId=" + encodeURIComponent(custId),
              headers: {"X-Internal-Token": process.env.INTERNAL_API_TOKEN || ""}}, function (error, response, body) {
            if (error) {
              return callback(error);
            }
            if (response.statusCode == 404) {
              console.log("No orders found for user: " + custId);
              return callback(null, []);
            }
            var orders = null;
            try {
              var parsed = response.statusCode === 200 ? JSON.parse(body) : null;
              orders = parsed && parsed._embedded ? parsed._embedded.customerOrders || [] : null;
            } catch (e) {}
            if (!Array.isArray(orders)) {
              // e.g. 403 if the internal token is wrong: an error for this request, not a crash of the shop
              console.log("Orders could not be read: HTTP " + response.statusCode);
              var failed = new Error("Your orders are not available right now.");
              failed.status = 503;
              return callback(failed);
            }
            callback(null, orders.map(customerOrderView));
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
    request({uri: endpoints.ordersUrl + "/orders/" + id, headers: {"X-Internal-Token": process.env.INTERNAL_API_TOKEN || ""}},
        function (error, response, body) {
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
      helpers.respondStatusBody(res, 200, JSON.stringify(customerOrderView(order)));
    });
  });

  // Cancel one of the logged-in customer's orders: orders puts its stock back. The customer id comes from the
  // session; orders checks the order is theirs and only accepts the call with the internal token.
  var INTERNAL_TOKEN = process.env.INTERNAL_API_TOKEN || "";
  app.post("/orders/:id/cancel", function (req, res, next) {
    var id = req.params.id;
    res.setHeader("Content-Type", "application/json");
    if (!ORDER_ID.test(id) || req.originalUrl.split("?")[0] !== "/orders/" + id + "/cancel") {
      return helpers.respondStatusBody(res, 404, JSON.stringify({message: "Order not found."}));
    }
    var custId = req.session.customerId;
    if (!req.cookies.logged_in || !custId) {
      return helpers.respondStatusBody(res, 401, JSON.stringify({message: "Log in to cancel an order."}));
    }
    // Same rule as placing an order: only from the shop's own scripts, never a cross-site form.
    if (req.get("X-Requested-With") !== "XMLHttpRequest") {
      return helpers.respondStatusBody(res, 403, JSON.stringify({message: "Request not allowed."}));
    }
    if (!INTERNAL_TOKEN) {
      return helpers.respondStatusBody(res, 503, JSON.stringify({message: "Orders cannot be cancelled right now."}));
    }
    request({
      uri: endpoints.ordersUrl + "/orders/" + id + "/cancel?customerId=" + encodeURIComponent(custId),
      method: "POST",
      json: true,
      headers: {"X-Internal-Token": INTERNAL_TOKEN}
    }, function (error, response, body) {
      if (error) {
        return next(error);
      }
      if (response.statusCode >= 400) {
        // Only orders' own refusals (409: already cancelled, too late, payment on hold) are passed on; anything
        // else gets a fixed message, so internal error text never reaches the browser.
        if (response.statusCode === 409 && body && typeof body.message === "string") {
          return helpers.respondStatusBody(res, 409, JSON.stringify({message: body.message}));
        }
        if (response.statusCode === 404) {
          return helpers.respondStatusBody(res, 404, JSON.stringify({message: "Order not found."}));
        }
        console.log("Cancel of order " + id + " failed with status " + response.statusCode);
        return helpers.respondStatusBody(res, 502, JSON.stringify({message: "The order could not be cancelled right now. Please try again later."}));
      }
      helpers.respondStatusBody(res, 200, JSON.stringify({
        status: body.status,
        // orders sends a timestamp here; the order pages read the same ISO form as in GET /orders/{id}
        cancelledAt: typeof body.cancelledAt === "number" ? new Date(body.cancelledAt).toISOString() : body.cancelledAt,
        refundDue: body.refundDue,
        refundState: body.refundState,
        refundedAt: typeof body.refundedAt === "number" ? new Date(body.refundedAt).toISOString() : body.refundedAt,
        // The order page redraws its progress from these.
        trackingStatus: body.trackingStatus,
        tracking: customerOrderView(body).tracking
      }));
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

    // Placing an order charges a card (and may renew Premium), so it must come from the shop's own scripts:
    // a cross-site form cannot set the X-Requested-With header that jQuery sends.
    if (req.get("X-Requested-With") !== "XMLHttpRequest") {
      return helpers.respondStatusBody(res, 403, JSON.stringify({message: "Request not allowed."}));
    }

    var custId = req.session.customerId;
    var buyNowBody = req.body && req.body.buyNow;
    var buyNow = buyNowBody ? buyNowLine(buyNowBody.itemId, buyNowBody.quantity) : null;
    if (buyNowBody && (!buyNow || buyNow.error)) {
      return helpers.respondStatusBody(res, 406, JSON.stringify({message: (buyNow && buyNow.error) || "That sock is not available."}));
    }
    // What the shopper is told to check if the order is refused: the basket, or the buy-now order page.
    var checkYour = buyNow ? "order" : "basket";
    var currencyGone = "Your currency is no longer available, so prices are now in US dollars. Your order was not placed: please check your " + checkYour + ".";
    var coupon = (req.body && typeof req.body.coupon === "string") ? req.body.coupon.trim() : "";
    if (coupon.length > 32) {
      return helpers.respondStatusBody(res, 406, JSON.stringify({message: "Coupon code is too long."}));
    }
    if (tooManyOrderAttempts(req, custId)) {
      return helpers.respondStatusBody(res, 429, JSON.stringify({message: "Too many order attempts. Please wait a few minutes."}));
    }
    // Orders with a coupon count towards the same limit as coupon previews.
    if (coupon && tooManyCouponAttempts(req, custId)) {
      return helpers.respondStatusBody(res, 429, JSON.stringify({message: "Too many coupon attempts. Please wait a few minutes."}));
    }
    // The total the basket showed: orders refuses the order if it would charge anything else.
    // Required: an order is only ever charged at a total the shopper was shown.
    var expectedTotal = req.body && req.body.expectedTotal;
    if (expectedTotal === undefined || expectedTotal === null) {
      return helpers.respondStatusBody(res, 400, JSON.stringify({message: "Please reload your " + checkYour + " and try again."}));
    }
    expectedTotal = String(expectedTotal);
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(expectedTotal)) {
      return helpers.respondStatusBody(res, 400, JSON.stringify({message: "Invalid order total."}));
    }
    // Loyalty points to spend, as the basket showed them (orders checks the customer has them, atomically).
    var points = req.body && req.body.points !== undefined && req.body.points !== null ? Number(req.body.points) : 0;
    if (!(points >= 0 && points <= 10000000 && Math.floor(points) === points)) {
      return helpers.respondStatusBody(res, 400, JSON.stringify({message: "Invalid number of points."}));
    }

    currencies.load(function (config) {
    // Priced and charged in the shopper's currency (the "currency" cookie), never one that is not offered.
    var currency = currencies.chosen(req, config);
    if (!currency) {
      // The chosen currency was withdrawn: back to US dollars, and the shopper re-checks the basket in them.
      currencies.resetCookie(res);
      return helpers.respondStatusBody(res, 409, JSON.stringify({message: currencyGone}));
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
              "card": null
            };
            if (buyNow) {
              // Orders prices the one sock from the catalogue; the cart is not read or changed.
              order.buyNow = {itemId: buyNow.itemId, quantity: buyNow.quantity};
            } else {
              order.items = endpoints.cartsUrl + "/" + custId + "/items";
            }
            if (coupon) {
              order.coupon = coupon;
            }
            order.currency = currency;
            order.expectedTotal = expectedTotal;
            if (points > 0) {
              order.points = points;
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
            body: order,
            // Orders only takes orders from the shop (it charges the customer's saved card).
            headers: {"X-Internal-Token": process.env.INTERNAL_API_TOKEN || ""}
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
              if (response.statusCode === 400 && /^Currency [A-Z]{3} is not supported/.test(message)) {
                // Withdrawn moments ago (before the shop's copy of the rates caught up): back to US dollars now.
                currencies.resetCookie(res);
                currencies.invalidate();
                return callback(null, 409, {message: currencyGone});
              }
              return callback(null, response.statusCode, {message: message});
            }
            callback(null, response.statusCode, customerOrderView(body));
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
  });

  // Preview a coupon against the current cart. The subtotal is computed here from the carts service
  // (the same source the orders service prices from), never taken from the browser.
  // With ?buyNow=<sock id>&quantity=<n>: against that one sock at its catalogue price instead (as orders prices a
  // buy-now order).
  function couponReply(res, status, body) {
    res.setHeader("Content-Type", "application/json");
    helpers.respondStatusBody(res, status, JSON.stringify(body));
  }

  app.get("/coupons/:code", function (req, res, next) {
    var custId = req.session.customerId;
    if (!req.cookies.logged_in || !custId) {
      return couponReply(res, 401, {valid: false, discount: 0, message: "Log in to use a coupon."});
    }
    if (tooManyCouponAttempts(req, custId)) {
      return couponReply(res, 429, {valid: false, discount: 0, message: "Too many coupon attempts. Please wait a few minutes."});
    }
    var code = (req.params.code || "").trim();
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(code)) {
      return couponReply(res, 200, {valid: false, discount: 0, message: "Coupon code is not valid."});
    }
    currencies.load(function (config) {
    var currency = currencies.chosen(req, config);
    if (!currency) {
      currencies.resetCookie(res);
      return couponReply(res, 409, {valid: false, discount: 0, message: "Your currency is no longer available, so prices are now in US dollars. Please reload the page."});
    }
    var rate = currencies.rateOf(config, currency);
    var buyNow = buyNowLine(req.query.buyNow, req.query.quantity);
    if (buyNow && buyNow.error) {
      return couponReply(res, 200, {valid: false, discount: 0, message: buyNow.error});
    }
    async.waterfall([
        function (callback) {
          if (buyNow) {
            return request(endpoints.catalogueUrl + "/catalogue/" + encodeURIComponent(buyNow.itemId), function (error, response, body) {
              if (error) {
                return callback(error);
              }
              if (response.statusCode === 404) {
                return callback(SOCK_UNAVAILABLE);
              }
              var sock = null;
              try {
                sock = response.statusCode === 200 ? JSON.parse(body) : null;
              } catch (e) {}
              if (sock && sock.id === buyNow.itemId && !(Number(sock.price) > 0)) {
                return callback(SOCK_UNAVAILABLE);
              }
              if (!sock || sock.id !== buyNow.itemId) {
                return callback(new Error("Could not price sock " + buyNow.itemId));
              }
              var cents = Currency.convertCents(Currency.toCents(sock.price), rate) * buyNow.quantity;
              callback(null, (cents / 100).toFixed(2));
            });
          }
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
            // In the shopper's currency, each unit price converted once, exactly as orders prices the order.
            var cents = items.reduce(function (sum, item) {
              return sum + Currency.convertCents(Currency.toCents(item.unitPrice), rate) * item.quantity;
            }, 0);
            callback(null, (cents / 100).toFixed(2));
          });
        },
        function (subtotal, callback) {
          var url = endpoints.ordersUrl + "/coupons/" + encodeURIComponent(code) + "/validate?subtotal=" + subtotal
              + "&customerId=" + encodeURIComponent(custId) + "&currency=" + encodeURIComponent(currency);
          request(url, function (error, response, body) {
            if (error) {
              return callback(error);
            }
            callback(null, response.statusCode, body);
          });
        }
    ],
    function (err, status, body) {
      if (err === SOCK_UNAVAILABLE) {
        return couponReply(res, 200, {valid: false, discount: 0, message: "That sock is not available."});
      }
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
        currency: result.currency || currency, message: result.message
      });
    });
    });
  });

  module.exports = app;
}());
