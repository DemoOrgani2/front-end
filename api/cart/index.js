(function (){
  'use strict';

  var async     = require("async")
    , express   = require("express")
    , request   = require("request")
    , helpers   = require("../../helpers")
    , endpoints = require("../endpoints")
    , app       = express()

  // Most of one sock per basket line; orders enforces the same limit (ORDER_MAX_QUANTITY_PER_ITEM there).
  var MAX_PER_ITEM = parseInt(process.env.ORDER_MAX_QUANTITY_PER_ITEM, 10) || 20;

  // List items in cart for current logged in user.
  app.get("/cart", function (req, res, next) {
    console.log("Request received: " + req.url + ", " + req.query.custId);
    var custId = helpers.getCustomerId(req, app.get("env"));
    console.log("Customer ID: " + custId);
    request(endpoints.cartsUrl + "/" + custId + "/items", function (error, response, body) {
      if (error) {
        return next(error);
      }
      helpers.respondStatusBody(res, response.statusCode, body)
    });
  });

  // Delete cart
  app.delete("/cart", function (req, res, next) {
    var custId = helpers.getCustomerId(req, app.get("env"));
    console.log('Attempting to delete cart for user: ' + custId);
    var options = {
      uri: endpoints.cartsUrl + "/" + custId,
      method: 'DELETE'
    };
    request(options, function (error, response, body) {
      if (error) {
        return next(error);
      }
      console.log('User cart deleted with status: ' + response.statusCode);
      helpers.respondStatus(res, response.statusCode);
    });
  });

  // Delete item from cart
  app.delete("/cart/:id", function (req, res, next) {
    if (req.params.id == null) {
      return next(new Error("Must pass id of item to delete"), 400);
    }

    console.log("Delete item from cart: " + req.url);

    var custId = helpers.getCustomerId(req, app.get("env"));

    var options = {
      uri: endpoints.cartsUrl + "/" + custId + "/items/" + req.params.id.toString(),
      method: 'DELETE'
    };
    request(options, function (error, response, body) {
      if (error) {
        return next(error);
      }
      console.log('Item deleted with status: ' + response.statusCode);
      helpers.respondStatus(res, response.statusCode);
    });
  });

  // Add new item to cart
  app.post("/cart", function (req, res, next) {
    console.log("Attempting to add to cart: " + JSON.stringify(req.body));

    if (req.body.id == null) {
      next(new Error("Must pass id of item to add"), 400);
      return;
    }

    var custId = helpers.getCustomerId(req, app.get("env"));

    async.waterfall([
        function (callback) {
          request(endpoints.catalogueUrl + "/catalogue/" + req.body.id.toString(), function (error, response, body) {
            console.log(body);
            callback(error, JSON.parse(body));
          });
        },
        function (item, callback) {
          // How many are already in the basket: adding one must stay within stock and the per-item limit.
          request(endpoints.cartsUrl + "/" + custId + "/items", function (error, response, body) {
            var inCart = 0;
            try {
              (JSON.parse(body) || []).forEach(function (line) {
                if (line && line.itemId === item.id) inCart += Number(line.quantity) || 0;
              });
            } catch (e) {}
            callback(null, item, inCart);
          });
        },
        function (item, inCart, callback) {
          // (Orders checks stock again, atomically, when the order is placed.)
          if (!(item.count > 0)) {
            var outOfStock = new Error((item.name || "This item") + " is out of stock.");
            outOfStock.status = 409;
            return callback(outOfStock);
          }
          if (inCart + 1 > item.count || inCart + 1 > MAX_PER_ITEM) {
            var limit = Math.min(item.count, MAX_PER_ITEM);
            var tooMany = new Error("You already have " + inCart + " of " + (item.name || "this item")
                + " in your basket; " + (limit === MAX_PER_ITEM ? "the most per order is " : "only ") + limit
                + (limit === MAX_PER_ITEM ? "." : (limit === 1 ? " is" : " are") + " in stock."));
            tooMany.status = 409;
            return callback(tooMany);
          }
          var options = {
            uri: endpoints.cartsUrl + "/" + custId + "/items",
            method: 'POST',
            json: true,
            body: {itemId: item.id, unitPrice: item.price}
          };
          console.log("POST to carts: " + options.uri + " body: " + JSON.stringify(options.body));
          request(options, function (error, response, body) {
            if (error) {
              callback(error)
                return;
            }
            callback(null, response.statusCode);
          });
        }
    ], function (err, statusCode) {
      if (err && err.status === 409) {
        res.setHeader("Content-Type", "application/json");
        return helpers.respondStatusBody(res, 409, JSON.stringify({message: err.message}));
      }
      if (err) {
        return next(err);
      }
      if (statusCode != 201) {
        return next(new Error("Unable to add to cart. Status code: " + statusCode))
      }
      helpers.respondStatus(res, statusCode);
    });
  });

// Update cart item
  app.post("/cart/update", function (req, res, next) {
    console.log("Attempting to update cart item: " + JSON.stringify(req.body));
    
    if (req.body.id == null) {
      next(new Error("Must pass id of item to update"), 400);
      return;
    }
    var quantity = Number(req.body.quantity);
    if (req.body.quantity == null || !Number.isInteger(quantity) || quantity < 1 || quantity > 1000) {
      return helpers.respondStatusBody(res, 400, JSON.stringify({message: "Quantity must be a whole number from 1 to 1000."}));
    }
    var custId = helpers.getCustomerId(req, app.get("env"));

    async.waterfall([
        function (callback) {
          request(endpoints.catalogueUrl + "/catalogue/" + req.body.id.toString(), function (error, response, body) {
            console.log(body);
            callback(error, JSON.parse(body));
          });
        },
        function (item, callback) {
          // No more than is in stock. (Orders checks stock again, atomically, when the order is placed.)
          var inStock = item.count > 0 ? item.count : 0;
          if (quantity > MAX_PER_ITEM && inStock >= MAX_PER_ITEM) {
            var overLimit = new Error("You can order at most " + MAX_PER_ITEM + " of each sock.");
            overLimit.status = 409;
            return callback(overLimit);
          }
          if (quantity > inStock) {
            var short = new Error(inStock > 0
                ? "Only " + inStock + " of " + (item.name || "this item") + (inStock === 1 ? " is" : " are") + " left."
                : (item.name || "This item") + " is out of stock.");
            short.status = 409;
            return callback(short);
          }
          var options = {
            uri: endpoints.cartsUrl + "/" + custId + "/items",
            method: 'PATCH',
            json: true,
            body: {itemId: item.id, quantity: quantity, unitPrice: item.price}
          };
          console.log("PATCH to carts: " + options.uri + " body: " + JSON.stringify(options.body));
          request(options, function (error, response, body) {
            if (error) {
              callback(error)
                return;
            }
            callback(null, response.statusCode);
          });
        }
    ], function (err, statusCode) {
      if (err && err.status === 409) {
        res.setHeader("Content-Type", "application/json");
        return helpers.respondStatusBody(res, 409, JSON.stringify({message: err.message}));
      }
      if (err) {
        return next(err);
      }
      if (statusCode != 202) {
        return next(new Error("Unable to add to cart. Status code: " + statusCode))
      }
      helpers.respondStatus(res, statusCode);
    });
  });
  
  module.exports = app;
}());
