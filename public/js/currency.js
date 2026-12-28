// Currency conversion and formatting, shared by the pages and the front-end server (and the same rule as the
// orders service, which prices orders): a US dollar amount becomes round_half_up(cents x rate) cents. Exact
// integer arithmetic, so the pages show to the cent what orders charges. Plain ES5: the server runs Node 4.
(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory();
    } else {
        root.Currency = factory();
    }
}(this, function () {
    "use strict";

    var LOCALES = {USD: "en-US", EUR: "en-IE", GBP: "en-GB", INR: "en-IN"};
    var SYMBOLS = {USD: "$", EUR: "\u20ac", GBP: "\u00a3", INR: "\u20b9"};
    var NAMES = {USD: "US dollar", EUR: "Euro", GBP: "Pound sterling", INR: "Indian rupee"};

    // "83.5" -> {whole: 83, micros: 500000}. Rates have at most 6 decimals (orders checks this).
    function parseRate(rate) {
        var m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(String(rate));
        if (!m) {
            throw new Error("Bad rate: " + rate);
        }
        return {whole: parseInt(m[1], 10), micros: parseInt(((m[2] || "") + "000000").slice(0, 6), 10)};
    }

    // Whole cents of a US dollar amount (catalogue prices have at most 2 decimals).
    function toCents(amount) {
        return Math.round((Number(amount) || 0) * 100);
    }

    // round_half_up(cents x rate), split so every intermediate stays an exact integer (well below 2^53).
    function convertCents(cents, rate) {
        var r = parseRate(rate);
        return cents * r.whole + Math.floor((cents * r.micros + 500000) / 1000000);
    }

    function convert(amount, rate) {
        return convertCents(toCents(amount), rate) / 100;
    }

    function format(amount, code) {
        code = code || "USD";
        var n = Number(amount) || 0;
        if (typeof Intl === "object" && Intl.NumberFormat) {
            try {
                return new Intl.NumberFormat(LOCALES[code] || "en-US", {style: "currency", currency: code}).format(n);
            } catch (e) {}
        }
        return (SYMBOLS[code] || code + " ") + n.toFixed(2);
    }

    return {
        convertCents: convertCents, convert: convert, toCents: toCents, format: format,
        symbol: function (code) { return SYMBOLS[code] || code; },
        name: function (code) { return NAMES[code] || code; }
    };
}));
