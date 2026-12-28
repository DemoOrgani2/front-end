(function () {
  'use strict';

  // The logged-in customer's wishlist (kept by orders, /wishlist/{customerId}, internal token):
  //   GET    /wishlist             the saved products, with their current catalogue details
  //   POST   /wishlist {"id": ..}  save a product (once)
  //   DELETE /wishlist/:id         remove it
  //   POST   /wishlist/:id/cart    move it to the basket: added with the basket's own rules (stock, per-item limit),
  //                                then taken off the wishlist; if the basket refuses, it stays on the wishlist
  // Only for registered, logged-in customers, always the session's customer. Changes must come from the shop's own
  // scripts (X-Requested-With), so another site cannot make them.
  var express = require("express")
    , request = require("request")
    , endpoints = require("../endpoints")
    , helpers = require("../../helpers")
    , addToCart = require("../cart/add")
    , app = express();

  var INTERNAL_TOKEN = process.env.INTERNAL_API_TOKEN || "";
  var ITEM_ID = /^[A-Za-z0-9-]{1,40}$/;

  function reply(res, status, body) {
    res.setHeader("Content-Type", "application/json");
    helpers.respondStatusBody(res, status, JSON.stringify(body));
  }

  // The logged-in customer, or null after answering 401.
  function customer(req, res) {
    var custId = req.session && req.session.customerId;
    if (!req.cookies.logged_in || !custId) {
      reply(res, 401, {message: "Log in to use your wishlist."});
      return null;
    }
    return custId;
  }

  function fromShop(req, res) {
    if (req.get("X-Requested-With") !== "XMLHttpRequest") {
      reply(res, 403, {message: "Request not allowed."});
      return false;
    }
    return true;
  }

  function orders(method, custId, itemId, body, callback) {
    request({uri: endpoints.ordersUrl + "/wishlist/" + encodeURIComponent(custId) + (itemId ? "/" + encodeURIComponent(itemId) : ""),
        method: method, json: true, body: body, timeout: 3000, headers: {"X-Internal-Token": INTERNAL_TOKEN}}, callback);
  }

  // The catalogue, for names, prices and stock on the wishlist page (only that page: the top bar uses /count).
  function catalogueList(callback) {
    request({uri: endpoints.catalogueUrl + "/catalogue?size=1000", json: true, timeout: 3000}, function (error, response, catalogue) {
      callback(!error && response.statusCode === 200 && Array.isArray(catalogue) ? catalogue : []);
    });
  }

  // How many products are saved, for the top bar (no catalogue lookup).
  app.get("/wishlist/count", function (req, res) {
    var custId = customer(req, res);
    if (!custId) return;
    orders("GET", custId, null, undefined, function (error, response, saved) {
      if (error || response.statusCode !== 200 || !Array.isArray(saved)) {
        return reply(res, 503, {message: "Your wishlist is not available right now."});
      }
      reply(res, 200, {count: saved.length});
    });
  });

  app.get("/wishlist", function (req, res) {
    var custId = customer(req, res);
    if (!custId) return;
    orders("GET", custId, null, undefined, function (error, response, saved) {
      if (error || response.statusCode !== 200 || !Array.isArray(saved)) {
        return reply(res, 503, {message: "Your wishlist is not available right now."});
      }
      catalogueList(function (catalogue) {
        var byId = {};
        (Array.isArray(catalogue) ? catalogue : []).forEach(function (p) { byId[p.id] = p; });
        reply(res, 200, saved.map(function (w) {
          var p = byId[w.itemId];
          return {
            itemId: w.itemId, addedAt: w.addedAt, priceWhenAdded: w.priceWhenAdded,
            available: !!p, name: p ? p.name : null, price: p ? p.price : null, count: p ? p.count : 0,
            imageUrl: p && p.imageUrl ? p.imageUrl[0] : null
          };
        }));
      });
    });
  });

  app.post("/wishlist", function (req, res) {
    var custId = customer(req, res);
    if (!custId || !fromShop(req, res)) return;
    var id = req.body && typeof req.body.id === "string" ? req.body.id : "";
    if (!ITEM_ID.test(id)) {
      return reply(res, 400, {message: "Invalid product."});
    }
    request({uri: endpoints.catalogueUrl + "/catalogue/" + encodeURIComponent(id), json: true, timeout: 3000}, function (error, response, product) {
      if (error || response.statusCode !== 200 || !product || product.id !== id) {
        return reply(res, 404, {message: "That product is not available."});
      }
      orders("PUT", custId, id, {price: product.price}, function (error, response, body) {
        if (!error && response.statusCode === 409 && body && typeof body.message === "string") {
          return reply(res, 409, {message: body.message}); // full
        }
        if (error || response.statusCode !== 200) {
          return reply(res, 503, {message: "Could not save it to your wishlist right now."});
        }
        reply(res, 200, {added: body.added === true, message: body.added === true
            ? product.name + " saved to your wishlist." : product.name + " is already on your wishlist."});
      });
    });
  });

  app.delete("/wishlist/:id", function (req, res) {
    var custId = customer(req, res);
    if (!custId || !fromShop(req, res)) return;
    var id = req.params.id;
    if (!ITEM_ID.test(id)) {
      return reply(res, 400, {message: "Invalid product."});
    }
    orders("DELETE", custId, id, undefined, function (error, response, body) {
      if (error || response.statusCode !== 200) {
        return reply(res, 503, {message: "Could not update your wishlist right now."});
      }
      reply(res, 200, {removed: body.removed === true});
    });
  });

  // "Save for later" from the basket: saved to the wishlist first, then taken out of the basket. If saving fails, it
  // stays in the basket.
  app.post("/wishlist/from-cart/:id", function (req, res) {
    var custId = customer(req, res);
    if (!custId || !fromShop(req, res)) return;
    var id = req.params.id;
    if (!ITEM_ID.test(id)) {
      return reply(res, 400, {message: "Invalid product."});
    }
    request({uri: endpoints.cartsUrl + "/" + custId + "/items", json: true, timeout: 3000}, function (error, response, lines) {
      var line = Array.isArray(lines) ? lines.filter(function (l) { return l && l.itemId === id; })[0] : null;
      if (error || !line) {
        return reply(res, 404, {message: "That product is not in your basket."});
      }
      orders("PUT", custId, id, {price: line.unitPrice}, function (error, response, body) {
        if (!error && response.statusCode === 409 && body && typeof body.message === "string") {
          return reply(res, 409, {message: body.message + " It stays in your basket."});
        }
        if (error || response.statusCode !== 200) {
          return reply(res, 503, {message: "Could not save it for later right now. It stays in your basket."});
        }
        request({uri: endpoints.cartsUrl + "/" + custId + "/items/" + encodeURIComponent(id), method: "DELETE", timeout: 3000}, function (error) {
          reply(res, 200, {saved: true, removedFromCart: !error});
        });
      });
    });
  });

  // Move to the basket. The product is first taken off the wishlist (atomically: of two moves at once only one gets
  // it), then added to the basket with the basket's rules; if the basket refuses it, it goes back on the wishlist as
  // it was saved. So it is in the basket at most once, and never lost.
  app.post("/wishlist/:id/cart", function (req, res) {
    var custId = customer(req, res);
    if (!custId || !fromShop(req, res)) return;
    var id = req.params.id;
    if (!ITEM_ID.test(id)) {
      return reply(res, 400, {message: "Invalid product."});
    }
    var quantity = req.body && req.body.quantity !== undefined ? Number(req.body.quantity) : 1;
    if (!(quantity >= 1 && quantity <= addToCart.MAX_PER_ITEM && Math.floor(quantity) === quantity)) {
      return reply(res, 400, {message: "Choose between 1 and " + addToCart.MAX_PER_ITEM + "."});
    }
    request({uri: endpoints.ordersUrl + "/wishlist/" + encodeURIComponent(custId) + "/" + encodeURIComponent(id) + "/take",
        method: "POST", json: true, timeout: 3000, headers: {"X-Internal-Token": INTERNAL_TOKEN}}, function (error, response, taken) {
      if (error || response.statusCode !== 200 || !taken) {
        return reply(res, 503, {message: "Your wishlist is not available right now."});
      }
      if (!taken.taken) {
        return reply(res, 404, {message: "That product is not on your wishlist."});
      }
      var putBack = function (done) {
        request({uri: endpoints.ordersUrl + "/wishlist/" + encodeURIComponent(custId) + "/" + encodeURIComponent(id) + "/restore",
            method: "POST", json: true, timeout: 3000, headers: {"X-Internal-Token": INTERNAL_TOKEN},
            body: {priceWhenAdded: taken.item.priceWhenAdded, addedAt: taken.item.addedAt}}, function (error, response, body) {
          if (error || response.statusCode !== 200) {
            console.log("Wishlist: could not put " + id + " back for " + custId + ": " + (error ? error.message : response.statusCode));
            return done(false);
          }
          done(!(body && body.restored === false));
        });
      };
      addToCart(custId, id, quantity, function (err, statusCode, product) {
        if (err && (err.status === 409 || err.status === 404)) {
          return putBack(function (ok) { reply(res, err.status, {message: err.message + (ok ? " It stays on your wishlist." : " Your wishlist filled up meanwhile, so it could not go back on it.")}); });
        }
        if (err || statusCode !== 201) {
          return putBack(function (ok) { reply(res, 503, {message: "Could not add it to your basket right now." + (ok ? " It stays on your wishlist." : "")}); });
        }
        reply(res, 200, {moved: true, quantity: quantity,
            message: (quantity > 1 ? quantity + " x " : "") + (product && product.name ? product.name : "It") + " " + (quantity > 1 ? "are" : "is") + " in your basket."});
      });
    });
  });

  module.exports = app;
}());
