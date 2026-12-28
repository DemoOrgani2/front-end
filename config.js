(function (){
  'use strict';

  var session      = require("express-session"),
      RedisStore   = require('connect-redis')(session),
      crypto       = require("crypto");

  // Signs the session cookie. Set SESSION_SECRET (the same for every front-end sharing a session store); without it
  // each start uses a random secret, so sessions do not survive a restart (the local store loses them anyway).
  var secret = process.env.SESSION_SECRET;
  if (!secret) {
    secret = crypto.randomBytes(32).toString("hex");
    console.log("SESSION_SECRET is not set: using a random session secret for this run.");
  }

  module.exports = {
    session: {
      name: 'md.sid',
      secret: secret,
      resave: false,
      saveUninitialized: true,
      // Not readable by scripts, and not sent with requests from other sites' pages or frames.
      cookie: {path: '/', httpOnly: true, sameSite: 'lax'}
    },

    session_redis: {
      store: new RedisStore({host: "session-db"}),
      name: 'md.sid',
      secret: secret,
      resave: false,
      saveUninitialized: true,
      // Not readable by scripts, and not sent with requests from other sites' pages or frames.
      cookie: {path: '/', httpOnly: true, sameSite: 'lax'}
    }
  };
}());
