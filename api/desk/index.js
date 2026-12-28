(function () {
  'use strict';

  // The returns desk: a page for staff to review and process return requests, served on its own port (DESK_PORT),
  // so on its own origin: nothing of the shop runs there, and the admin token a person enters stays in that origin.
  // Its API forwards a fixed set of returns-desk calls to orders, with the admin token the person typed (the
  // front-end itself holds none). Bind the port to the local machine only (see docker-compose.demoorgani2.yml).
  var express   = require("express")
    , path      = require("path")
    , request   = require("request")
    , bodyParser = require("body-parser")
    , endpoints = require("../endpoints")
    , customerOrderView = require("../orders/view")
    , app       = express();

  var ID = /^[a-f0-9]{24}$/;
  var SOCK_ID = /^[A-Za-z0-9-]{1,40}$/;
  var STATUS = /^[A-Z_]{1,20}$/;
  var ACTIONS = ["approve", "reject", "received", "refund", "refunded", "replace", "refund-instead", "restock", "points"];
  var DIR = path.join(__dirname, "..", "..", "desk");
  var PUBLIC = path.join(__dirname, "..", "..", "public");

  // Host names the desk answers to (it is reached as http://127.0.0.1:8182/): anything else, e.g. a web page that
  // rebinds its own name to this machine, is refused.
  var HOSTS = (process.env.DESK_HOSTS || "127.0.0.1:8182,localhost:8182").split(",").map(function (h) { return h.trim().toLowerCase(); });

  // Token attempts: each one counts from the moment it is made (so parallel guesses count too) and is forgotten
  // only if the token was right. After 20 wrong ones in 10 minutes (for everyone together: the desk is reached
  // through one local port, so addresses tell nothing apart), attempts are slowed to one every 3 seconds rather than
  // refused: guessing the long random token stays hopeless, and nobody can lock staff out by sending wrong ones.
  var attempts = [];
  var lastSlowed = 0;
  function tooManyFailures() {
    var now = Date.now();
    attempts = attempts.filter(function (t) { return now - t < 10 * 60 * 1000; });
    if (attempts.length < 20) {
      return false;
    }
    if (now - lastSlowed >= 3000) {
      lastSlowed = now;
      return false;
    }
    return true;
  }
  function attempt() {
    var t = Date.now() + Math.random(); // unique, so it can be taken out again
    attempts.push(t);
    return function forget() {
      var i = attempts.indexOf(t);
      if (i >= 0) attempts.splice(i, 1);
    };
  }

  app.disable("x-powered-by");
  app.use(function (req, res, next) {
    if (HOSTS.indexOf(String(req.get("Host") || "").toLowerCase()) < 0) {
      return res.status(421).type("text/plain").send("Wrong host.");
    }
    next();
  });
  app.use(function (req, res, next) {
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
        + "font-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  app.use(bodyParser.json({limit: "4kb"}));

  // The page and its own files; from the shop only the stylesheets, fonts and jQuery (no shop page or script).
  app.get("/", function (req, res) { res.sendFile(path.join(DIR, "index.html")); });
  app.get("/desk.js", function (req, res) { res.sendFile(path.join(DIR, "desk.js")); });
  app.get("/desk.css", function (req, res) { res.sendFile(path.join(DIR, "desk.css")); });
  app.get("/vendor/jquery.js", function (req, res) { res.sendFile(path.join(PUBLIC, "js", "jquery-1.11.0.min.js")); });
  app.get("/vendor/css/bootstrap.min.css", function (req, res) { res.sendFile(path.join(PUBLIC, "css", "bootstrap.min.css")); });
  app.get("/vendor/css/font-awesome.css", function (req, res) { res.sendFile(path.join(PUBLIC, "css", "font-awesome.css")); });
  app.use("/vendor/fonts", express.static(path.join(PUBLIC, "fonts"), {index: false, dotfiles: "deny"}));
  // font-awesome.css looks for its fonts next to it (css/fonts/).
  app.use("/vendor/css/fonts", express.static(path.join(PUBLIC, "css", "fonts"), {index: false, dotfiles: "deny"}));

  function reply(res, status, body) {
    res.status(status).type("application/json").send(JSON.stringify(body));
  }

  // Forwards to orders with the person's admin token; their refusals are passed on as messages only.
  function forward(req, res, method, uri, shape) {
    var token = req.get("X-Admin-Token") || "";
    if (!token || token.length > 200) {
      return reply(res, 401, {message: "Sign in with the admin token."});
    }
    if (tooManyFailures()) {
      return reply(res, 429, {message: "Too many wrong tokens recently: please wait a few seconds and try again."});
    }
    var forget = attempt();
    request({uri: uri, method: method, json: true, headers: {"X-Admin-Token": token}}, function (error, response, body) {
      if (error) {
        forget();
        return reply(res, 502, {message: "Orders is not reachable right now."});
      }
      if (response.statusCode === 403) {
        return reply(res, 403, {message: "That admin token is not valid."}); // stays counted
      }
      forget();
      if (response.statusCode >= 400) {
        var message = body && typeof body.message === "string" ? body.message : "Request refused (" + response.statusCode + ").";
        return reply(res, response.statusCode >= 500 ? 502 : response.statusCode, {message: message});
      }
      reply(res, 200, shape ? shape(body) : body);
    });
  }

  app.get("/api/returns", function (req, res) {
    var status = req.query.status;
    if (status !== undefined && (typeof status !== "string" || !STATUS.test(status))) {
      return reply(res, 400, {message: "Invalid status."});
    }
    forward(req, res, "GET", endpoints.ordersUrl + "/returns" + (status ? "?status=" + status : ""));
  });

  app.post("/api/returns/:id/:action", function (req, res) {
    var id = req.params.id, action = req.params.action, q = req.query, params = [];
    if (!ID.test(id) || ACTIONS.indexOf(action) < 0) {
      return reply(res, 404, {message: "Not found."});
    }
    if (action === "reject" && q.reason !== undefined) {
      if (typeof q.reason !== "string" || q.reason.length > 500) return reply(res, 400, {message: "The reason is too long."});
      params.push("reason=" + encodeURIComponent(q.reason));
    }
    if (action === "received" && q.restock !== undefined) {
      if (q.restock !== "true" && q.restock !== "false") return reply(res, 400, {message: "Invalid restock."});
      params.push("restock=" + q.restock);
    }
    if (action === "received" && q.shopFault !== undefined) {
      if (q.shopFault !== "true" && q.shopFault !== "false") return reply(res, 400, {message: "Invalid shopFault."});
      params.push("shopFault=" + q.shopFault);
    }
    if ((action === "restock" || action === "points") && q.done !== undefined) {
      if (q.done !== "true" && q.done !== "false") return reply(res, 400, {message: "Invalid done."});
      params.push("done=" + q.done);
    }
    forward(req, res, "POST", endpoints.ordersUrl + "/returns/" + id + "/" + action + (params.length ? "?" + params.join("&") : ""));
  });

  // The order a return belongs to: what the desk needs (no card or account details).
  app.get("/api/orders/:id", function (req, res) {
    if (!ID.test(req.params.id)) return reply(res, 404, {message: "Not found."});
    forward(req, res, "GET", endpoints.ordersUrl + "/orders/" + req.params.id, function (o) {
      var v = customerOrderView(o);
      return {id: req.params.id, date: v.date, total: v.total, shipping: v.shipping, currency: v.currency, items: v.items,
        trackingStatus: v.trackingStatus, couponCode: v.couponCode || null, pointsRedeemed: v.pointsRedeemed || 0,
        customer: v.customer || null, replacementFor: v.replacementFor || null};
    });
  });

  // Sock names (the catalogue is public).
  app.get("/api/catalogue/:id", function (req, res) {
    if (!SOCK_ID.test(req.params.id)) return reply(res, 404, {message: "Not found."});
    request({uri: endpoints.catalogueUrl + "/catalogue/" + encodeURIComponent(req.params.id), json: true}, function (error, response, body) {
      if (error || response.statusCode !== 200 || !body) return reply(res, 404, {message: "Not found."});
      reply(res, 200, {id: body.id, name: body.name});
    });
  });

  app.use(function (req, res) { reply(res, 404, {message: "Not found."}); });

  module.exports = app;
}());
