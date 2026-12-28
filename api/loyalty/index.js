(function () {
  'use strict';

  // GET /loyalty: the logged-in customer's loyalty points and the programme's rules, from orders (which keeps the
  // ledger). The customer is always the session's, never one named by the browser.
  var express = require("express")
    , request = require("request")
    , endpoints = require("../endpoints")
    , helpers = require("../../helpers")
    , app = express();

  var INTERNAL_TOKEN = process.env.INTERNAL_API_TOKEN || "";

  app.get("/loyalty", function (req, res) {
    var custId = req.session.customerId;
    res.setHeader("Content-Type", "application/json");
    if (!req.cookies.logged_in || !custId) {
      return helpers.respondStatusBody(res, 401, JSON.stringify({message: "Log in to see your points."}));
    }
    request({uri: endpoints.ordersUrl + "/loyalty/" + encodeURIComponent(custId), json: true, timeout: 3000,
        headers: {"X-Internal-Token": INTERNAL_TOKEN}}, function (error, response, body) {
      if (error || response.statusCode !== 200 || !body || typeof body.balance !== "number") {
        console.log("Loyalty not loaded: " + (error ? error.message : "status " + (response && response.statusCode)));
        return helpers.respondStatusBody(res, 503, JSON.stringify({message: "Your points are not available right now."}));
      }
      helpers.respondStatusBody(res, 200, JSON.stringify({
        balance: body.balance, pending: body.pending, pointsPerUsd: body.pointsPerUsd,
        pointValueCents: body.pointValueCents, pointValueUsd: body.pointValueUsd, expiryMonths: body.expiryMonths,
        recent: (body.recent || []).slice(0, 20).map(function (e) {
          return {type: e.type, points: e.points, at: e.at, orderId: e.orderId, reason: e.reason};
        })
      }));
    });
  });

  module.exports = app;
}());
