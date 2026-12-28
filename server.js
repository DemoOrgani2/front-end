var request      = require("request")
  , express      = require("express")
  , morgan       = require("morgan")
  , path         = require("path")
  , bodyParser   = require("body-parser")
  , async        = require("async")
  , cookieParser = require("cookie-parser")
  , session      = require("express-session")
  , config       = require("./config")
  , helpers      = require("./helpers")
  , cart         = require("./api/cart")
  , catalogue    = require("./api/catalogue")
  , orders       = require("./api/orders")
  , returns      = require("./api/returns")
  , membership   = require("./api/membership")
  , currencies   = require("./api/currencies")
  , loyalty      = require("./api/loyalty")
  , wishlist     = require("./api/wishlist")
  , user         = require("./api/user")
  , metrics      = require("./api/metrics")
  , app          = express()


// No other site may show the shop's pages in a frame (clickjacking: e.g. a framed checkout or Buy now page with a
// decoy over the order button). Set first, so every response carries it: pages, API answers and redirects.
app.use(function (req, res, next) {
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
  next();
});
app.use(helpers.rewriteSlash);
app.use(metrics);
app.use(express.static("public"));
if(process.env.SESSION_REDIS) {
    console.log('Using the redis based session manager');
    app.use(session(config.session_redis));
}
else {
    console.log('Using local session manager');
    app.use(session(config.session));
}

app.use(bodyParser.json());
app.use(cookieParser());
app.use(helpers.sessionMiddleware);
app.use(morgan("dev", {}));

var domain = "";
process.argv.forEach(function (val, index, array) {
  var arg = val.split("=");
  if (arg.length > 1) {
    if (arg[0] == "--domain") {
      domain = arg[1];
      console.log("Setting domain to:", domain);
    }
  }
});

/* Mount API endpoints */
app.use(cart);
app.use(catalogue);
app.use(returns); // before orders: its "/orders/*" catch-all would answer /orders/{id}/returns
app.use(orders);
app.use(membership);
app.use(currencies);
app.use(loyalty);
app.use(wishlist);
app.use(user);

// The returns desk, for staff, on its own port (and so its own origin): see api/desk/index.js.
if (process.env.DESK_PORT) {
  var desk = require("./api/desk");
  desk.listen(Number(process.env.DESK_PORT), function () {
    console.log("Returns desk listening on port " + process.env.DESK_PORT);
  });
}

app.use(helpers.errorHandler);

var server = app.listen(process.env.PORT || 8079, function () {
  var port = server.address().port;
  console.log("App now running in %s mode on port %d", app.get("env"), port);
});
