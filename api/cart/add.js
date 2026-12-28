(function () {
  'use strict';

  // Adds a product to a customer's basket (one, or quantity), with the shop's rules: the product must exist and be in
  // stock, and a basket line may hold at most what is in stock and at most MAX_PER_ITEM. Used by POST /cart and by
  // "move to cart" on the wishlist, so both follow the same rules. (Orders checks stock again, atomically, at
  // checkout.) callback(err, statusCode, item): err.status 409 carries a message for the shopper; item is the
  // catalogue entry. A new line is created with the quantity; an existing one keeps its price and is set to the sum.
  var async = require("async")
    , request = require("request")
    , endpoints = require("../endpoints");

  var MAX_PER_ITEM = parseInt(process.env.ORDER_MAX_QUANTITY_PER_ITEM, 10) || 20;

  module.exports = function addToCart(custId, itemId, quantity, callback) {
    if (typeof quantity === "function") {
      callback = quantity;
      quantity = 1;
    }
    quantity = Math.max(1, Math.floor(Number(quantity) || 1));
    async.waterfall([
        function (callback) {
          request({uri: endpoints.catalogueUrl + "/catalogue/" + encodeURIComponent(String(itemId)), timeout: 5000}, function (error, response, body) {
            if (error) {
              return callback(error);
            }
            var item = null;
            try {
              item = response.statusCode === 200 ? JSON.parse(body) : null;
            } catch (e) {}
            if (!item || !item.id) {
              var missing = new Error("That product is not available.");
              missing.status = 404;
              return callback(missing);
            }
            callback(null, item);
          });
        },
        function (item, callback) {
          // How many are already in the basket: adding one must stay within stock and the per-item limit.
          request({uri: endpoints.cartsUrl + "/" + custId + "/items", timeout: 5000}, function (error, response, body) {
            var inCart = 0, existing = null;
            try {
              (JSON.parse(body) || []).forEach(function (line) {
                if (line && line.itemId === item.id) {
                  inCart += Number(line.quantity) || 0;
                  existing = line;
                }
              });
            } catch (e) {}
            callback(null, item, inCart, existing);
          });
        },
        function (item, inCart, existing, callback) {
          if (!(item.count > 0)) {
            var outOfStock = new Error((item.name || "This item") + " is out of stock.");
            outOfStock.status = 409;
            return callback(outOfStock);
          }
          if (inCart + quantity > item.count || inCart + quantity > MAX_PER_ITEM) {
            var limit = Math.min(item.count, MAX_PER_ITEM);
            var tooMany = new Error("You already have " + inCart + " of " + (item.name || "this item")
                + " in your basket; " + (limit === MAX_PER_ITEM ? "the most per order is " : "only ") + limit
                + (limit === MAX_PER_ITEM ? "." : (limit === 1 ? " is" : " are") + " in stock."));
            tooMany.status = 409;
            return callback(tooMany);
          }
          // carts: POST creates a line with the quantity given (or adds 1 to an existing one); PATCH sets a line's
          // quantity, keeping the price it was added at.
          var options = existing && quantity > 1 ? {
            uri: endpoints.cartsUrl + "/" + custId + "/items",
            method: 'PATCH',
            json: true,
            timeout: 5000,
            body: {itemId: item.id, quantity: inCart + quantity, unitPrice: existing.unitPrice}
          } : {
            uri: endpoints.cartsUrl + "/" + custId + "/items",
            method: 'POST',
            json: true,
            timeout: 5000,
            body: existing ? {itemId: item.id, unitPrice: item.price} : {itemId: item.id, unitPrice: item.price, quantity: quantity}
          };
          request(options, function (error, response) {
            if (error) {
              return callback(error);
            }
            // Both answer success (201 created, 202 updated): reported as 201, as POST /cart always did.
            callback(null, response.statusCode === 202 ? 201 : response.statusCode, item);
          });
        }
    ], callback);
  };

  module.exports.MAX_PER_ITEM = MAX_PER_ITEM;
}());
