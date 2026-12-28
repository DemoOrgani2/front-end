(function () {
  'use strict';

  // Returns and replacements of delivered orders, for the logged-in customer (see orders' ReturnService). The
  // customer is always the session's; orders is asked with the shop's internal token.
  var express   = require("express")
    , request   = require("request")
    , endpoints = require("../endpoints")
    , helpers   = require("../../helpers")
    , app       = express();

  var INTERNAL_TOKEN = process.env.INTERNAL_API_TOKEN || "";
  var ID = /^[a-f0-9]{24}$/;
  var SOCK_ID = /^[A-Za-z0-9-]{1,40}$/;
  // Return requests per customer (and address): each one is work for the returns desk.
  var tooManyReturnRequests = require("../rate-limit").createLimiter(
      {windowMs: 10 * 60 * 1000, perCustomer: 10, perAddress: 30, maxKeys: 10000});

  function reply(res, status, body) {
    res.setHeader("Content-Type", "application/json");
    helpers.respondStatusBody(res, status, JSON.stringify(body));
  }

  function iso(d) {
    if (typeof d === "number") return new Date(d).toISOString();
    return typeof d === "string" ? d : null;
  }

  // What a page may see of a return request: not internal notes, payment ids or stock handling.
  function returnView(r) {
    if (!r || typeof r !== "object") return null;
    return {
      id: r.id, orderId: r.orderId, type: r.type, reason: r.reason, comment: r.comment || null, status: r.status,
      items: (Array.isArray(r.items) ? r.items : []).map(function (l) {
        return {itemId: l.itemId, quantity: l.quantity, unitPrice: l.unitPrice};
      }),
      events: (Array.isArray(r.events) ? r.events : []).map(function (e) { return {status: e.status, at: iso(e.at)}; }),
      createdAt: iso(r.createdAt), rejectReason: r.rejectReason || null, currency: r.currency || "USD",
      estimatedRefund: r.estimatedRefund, refundAmount: r.priced ? r.refundAmount : null,
      // NEEDS_ATTENTION is the returns desk's business: to the customer it is still being processed.
      refundState: r.refundState === "NEEDS_ATTENTION" ? "PENDING" : (r.refundState || null),
      refundedAt: iso(r.refundedAt), pointsReturned: r.pointsReturned || 0, pointsTakenBack: r.pointsTakenBack || 0,
      replacementOrderId: r.replacementOrderId || null,
      // Waiting for stock, interrupted, or a cancelled replacement order: to the customer, all "waiting".
      replacementState: r.replacementState === "OUT_OF_STOCK" || r.replacementState === "SENDING"
          || r.replacementState === "REPLACEMENT_CANCELLED" ? "WAITING" : (r.replacementState || null),
      returnCarrier: r.returnCarrier || null, returnTrackingNumber: r.returnTrackingNumber || null, sentBackAt: iso(r.sentBackAt),
      shippingRefunded: r.shippingRefunded || 0, couponReturned: r.couponReturned || null,
      pointsShortfallDeducted: r.pointsShortfallDeducted || 0
    };
  }

  function loggedInCustomer(req, res) {
    var custId = req.session.customerId;
    if (!req.cookies.logged_in || !custId) {
      reply(res, 401, {message: "Please log in."});
      return null;
    }
    return custId;
  }

  // orders' refusals (400 invalid, 404 not found, 409 not possible now) are passed on as their message only.
  function passOn(res, error, response, body, ok) {
    if (error) {
      console.log("Returns request failed: " + error.message);
      return reply(res, 502, {message: "Returns are not available right now. Please try again later."});
    }
    var status = response.statusCode;
    if (status === 200 || status === 201) {
      return reply(res, status, ok(body));
    }
    var message = body && typeof body.message === "string" ? body.message : null;
    if ((status === 400 || status === 409) && message) {
      return reply(res, status, {message: message});
    }
    if (status === 404) {
      return reply(res, 404, {message: "Not found."});
    }
    console.log("Returns request answered " + status);
    reply(res, 502, {message: "Returns are not available right now. Please try again later."});
  }

  app.get("/orders/:id/returns", function (req, res) {
    var custId = loggedInCustomer(req, res);
    if (!custId) return;
    if (!ID.test(req.params.id) || req.originalUrl.split("?")[0] !== "/orders/" + req.params.id + "/returns") {
      return reply(res, 404, {message: "Not found."});
    }
    request({uri: endpoints.ordersUrl + "/orders/" + req.params.id + "/returns?customerId=" + encodeURIComponent(custId),
      json: true, headers: {"X-Internal-Token": INTERNAL_TOKEN}}, function (error, response, body) {
      passOn(res, error, response, body, function (o) {
        return {
          eligible: o.eligible === true, reason: typeof o.reason === "string" ? o.reason : null,
          returnableUntil: iso(o.returnableUntil), returnable: o.returnable && typeof o.returnable === "object" ? o.returnable : {},
          types: Array.isArray(o.types) ? o.types : [], returns: (Array.isArray(o.returns) ? o.returns : []).map(returnView)
        };
      });
    });
  });

  app.post("/orders/:id/returns", function (req, res) {
    var custId = loggedInCustomer(req, res);
    if (!custId) return;
    // Only from the shop's own pages (a cross-site form cannot send this header).
    if (req.get("X-Requested-With") !== "XMLHttpRequest") {
      return reply(res, 403, {message: "Request not allowed."});
    }
    if (!ID.test(req.params.id) || req.originalUrl.split("?")[0] !== "/orders/" + req.params.id + "/returns") {
      return reply(res, 404, {message: "Not found."});
    }
    if (tooManyReturnRequests(req, custId)) {
      return reply(res, 429, {message: "Too many return requests. Please wait a few minutes."});
    }
    var b = req.body || {};
    var items = Array.isArray(b.items) ? b.items : null;
    var valid = typeof b.type === "string" && typeof b.reason === "string" && b.type.length <= 20 && b.reason.length <= 30
        && (b.comment === undefined || b.comment === null || (typeof b.comment === "string" && b.comment.length <= 500))
        && items && items.length >= 1 && items.length <= 50 && items.every(function (i) {
          return i && typeof i.itemId === "string" && SOCK_ID.test(i.itemId)
              && typeof i.quantity === "number" && Math.floor(i.quantity) === i.quantity && i.quantity >= 0 && i.quantity <= 1000;
        });
    if (!valid) {
      return reply(res, 400, {message: "Please choose the items, a reason and whether you want a refund or a replacement."});
    }
    request({uri: endpoints.ordersUrl + "/orders/" + req.params.id + "/returns?customerId=" + encodeURIComponent(custId),
      method: "POST", json: true, headers: {"X-Internal-Token": INTERNAL_TOKEN},
      body: {type: b.type, reason: b.reason, comment: b.comment || null,
        items: items.map(function (i) { return {itemId: i.itemId, quantity: i.quantity}; })}
    }, function (error, response, body) {
      passOn(res, error, response, body, returnView);
    });
  });

  app.post("/returns/:id/cancel", function (req, res) {
    var custId = loggedInCustomer(req, res);
    if (!custId) return;
    if (req.get("X-Requested-With") !== "XMLHttpRequest") {
      return reply(res, 403, {message: "Request not allowed."});
    }
    if (!ID.test(req.params.id) || req.originalUrl.split("?")[0] !== "/returns/" + req.params.id + "/cancel") {
      return reply(res, 404, {message: "Not found."});
    }
    request({uri: endpoints.ordersUrl + "/returns/" + req.params.id + "/cancel?customerId=" + encodeURIComponent(custId),
      method: "POST", json: true, headers: {"X-Internal-Token": INTERNAL_TOKEN}}, function (error, response, body) {
      passOn(res, error, response, body, returnView);
    });
  });

  // The customer has sent the parcel back (optionally with the carrier and tracking number).
  app.post("/returns/:id/sent", function (req, res) {
    var custId = loggedInCustomer(req, res);
    if (!custId) return;
    if (req.get("X-Requested-With") !== "XMLHttpRequest") {
      return reply(res, 403, {message: "Request not allowed."});
    }
    if (!ID.test(req.params.id) || req.originalUrl.split("?")[0] !== "/returns/" + req.params.id + "/sent") {
      return reply(res, 404, {message: "Not found."});
    }
    var b = req.body || {};
    var str = function (v) { return v === undefined || v === null || (typeof v === "string" && v.length <= 40); };
    if (!str(b.carrier) || !str(b.trackingNumber)) {
      return reply(res, 400, {message: "Please give the carrier and tracking number as printed (at most 40 characters)."});
    }
    request({uri: endpoints.ordersUrl + "/returns/" + req.params.id + "/sent?customerId=" + encodeURIComponent(custId),
      method: "POST", json: true, headers: {"X-Internal-Token": INTERNAL_TOKEN},
      body: {carrier: b.carrier || null, trackingNumber: b.trackingNumber || null}}, function (error, response, body) {
      passOn(res, error, response, body, returnView);
    });
  });

  module.exports = app;
  module.exports.returnView = returnView;
}());
