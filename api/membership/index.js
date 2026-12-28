(function (){
  'use strict';

  var express       = require("express")
    , request       = require("request")
    , endpoints     = require("../endpoints")
    , helpers       = require("../../helpers")
    , customerLinks = require("../customer-links")
    , app           = express()

  // Premium membership for the logged-in customer. Membership is stored, billed and priced by the orders
  // service; the customer id always comes from the session, never from the browser.
  //
  // The orders service only accepts these calls with the internal token (INTERNAL_API_TOKEN), so other
  // things on the network cannot read or change someone's membership.
  var INTERNAL_TOKEN = process.env.INTERNAL_API_TOKEN || "";
  if (!INTERNAL_TOKEN) {
    console.log("INTERNAL_API_TOKEN is not set: Premium membership is unavailable.");
  }

  function reply(res, status, body) {
    res.setHeader("Content-Type", "application/json");
    helpers.respondStatusBody(res, status, JSON.stringify(body));
  }

  function customerId(req) {
    return (req.cookies.logged_in && req.session.customerId) ? req.session.customerId : null;
  }

  function parse(body) {
    if (body && typeof body === "object") return body;
    try {
      return JSON.parse(body);
    } catch (e) {
      return null;
    }
  }

  // Fields the shop shows. Payment links never leave the server.
  function plan(p) {
    return {
      fee: Number(p.fee), months: p.months, discountPercent: Number(p.discountPercent),
      freeShipping: p.freeShipping === true, standardShipping: Number(p.standardShipping)
    };
  }

  function view(result) {
    var v = plan(result);
    v.loggedIn = true;
    // A membership that has run out but renews with the next order is shown (and priced) as a membership.
    v.member = result.member || result.renewalDue === true;
    v.renewalDue = result.renewalDue === true;
    v.paymentUnconfirmed = !!result.paymentUncertainAt;
    v.since = result.since;
    v.expiresAt = result.expiresAt;
    v.autoRenew = result.autoRenew === true;
    v.cancelledAt = result.cancelledAt;
    v.renewalFailedAt = result.renewalFailedAt;
    v.complimentary = result.complimentary === true;
    v.totalPaid = Number(result.totalPaid) || 0;
    v.savings = Number(result.savings) || 0;
    v.memberOrders = result.memberOrders || 0;
    return v;
  }

  function call(method, path, body, callback) {
    request({
      uri: endpoints.ordersUrl + "/memberships/" + path,
      method: method,
      headers: {"X-Internal-Token": INTERNAL_TOKEN},
      json: body === undefined ? undefined : body
    }, function (error, response, responseBody) {
      callback(error, response && response.statusCode, parse(responseBody));
    });
  }

  function forward(res, next) {
    return function (error, status, result) {
      if (error) {
        console.log("Membership call failed: " + error.message);
        return reply(res, 502, {message: "Could not reach membership right now. Please try again."});
      }
      if (status === 200 && result && typeof result.member === "boolean") {
        return reply(res, 200, view(result));
      }
      if (status === 406 || status === 409) {
        // Declined card, missing card or address, payment already in progress: the message is for the shopper.
        return reply(res, status, {message: (result && typeof result.message === "string") ? result.message : "Could not update your membership."});
      }
      console.log("Membership call failed: status " + status);
      reply(res, status === 503 ? 503 : 502, {message: status === 503
          ? "Premium is unavailable right now." : "Could not reach membership right now. Please try again."});
    };
  }

  // Joining and cancelling change state (and joining charges a card), so they must come from the shop's own
  // scripts: a cross-site form or image cannot set the X-Requested-With header that jQuery sends.
  function fromShopScript(req) {
    return req.get("X-Requested-With") === "XMLHttpRequest";
  }

  app.get("/membership", function (req, res, next) {
    var custId = customerId(req);
    if (!custId) {
      // Visitors who are not logged in see the plan, so they can see what they would save.
      return call("GET", "plan", undefined, function (error, status, result) {
        if (error || status !== 200 || !result) {
          return reply(res, 502, {message: "Could not reach membership right now."});
        }
        var v = plan(result);
        v.loggedIn = false;
        v.member = false;
        v.savings = 0;
        v.memberOrders = 0;
        reply(res, 200, v);
      });
    }
    call("GET", encodeURIComponent(custId), undefined, forward(res, next));
  });

  app.post("/membership", function (req, res, next) {
    var custId = customerId(req);
    if (!custId) {
      return reply(res, 401, {message: "Log in to join Premium."});
    }
    if (!fromShopScript(req)) {
      return reply(res, 403, {message: "Request not allowed."});
    }
    customerLinks(custId, function (error, links) {
      if (error) {
        console.log("Could not look up payment details for " + custId + ": " + error.message);
        return reply(res, 502, {message: "Could not reach membership right now. Please try again."});
      }
      call("PUT", encodeURIComponent(custId), links, forward(res, next));
    });
  });

  app.delete("/membership", function (req, res, next) {
    var custId = customerId(req);
    if (!custId) {
      return reply(res, 401, {message: "Log in to manage your membership."});
    }
    if (!fromShopScript(req)) {
      return reply(res, 403, {message: "Request not allowed."});
    }
    call("DELETE", encodeURIComponent(custId), undefined, forward(res, next));
  });

  module.exports = app;
}());
