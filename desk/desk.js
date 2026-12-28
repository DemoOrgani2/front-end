// The returns desk: lists return requests and offers the next steps for each (see orders' ReturnService).
// Everything is built with .text() / .attr(): no value from the server is ever parsed as HTML.
(function ($) {
    'use strict';

    var TOKEN_KEY = "deskAdminToken";
    var state = {filter: "ACTION", returns: [], orders: {}, socks: {}};

    function token() {
        try { return window.sessionStorage.getItem(TOKEN_KEY) || ""; } catch (e) { return ""; }
    }

    function api(method, url) {
        return $.ajax({url: url, type: method, dataType: "json", cache: false, headers: {"X-Admin-Token": token()}});
    }

    function message(kind, text) {
        var box = $('#message').empty();
        if (text) box.append($('<div class="alert"></div>').addClass('alert-' + kind).text(text));
    }

    function errorOf(x) {
        return (x.responseJSON && x.responseJSON.message) || "The request failed.";
    }

    function when(s) {
        if (!s) return "";
        var d = new Date(String(s).replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
        return isNaN(d.getTime()) ? String(s) : d.toLocaleString();
    }

    function money(n, currency) {
        try {
            return new Intl.NumberFormat("en", {style: "currency", currency: currency || "USD"}).format(Number(n) || 0);
        } catch (e) {
            return (currency || "USD") + " " + (Number(n) || 0).toFixed(2);
        }
    }

    // What the desk has to do next, if anything.
    function needsAction(r) {
        if (r.status === "REQUESTED" || r.status === "APPROVED" || r.status === "SENT_BACK") return true;
        return r.status === "RECEIVED" || problems(r).length > 0;
    }

    function stale(r) {
        return r.updatedAt && Date.now() - new Date(String(r.updatedAt).replace(/([+-]\d{2})(\d{2})$/, "$1:$2")).getTime() > 5 * 60 * 1000;
    }

    function problems(r) {
        var p = [];
        if (r.refundState === "NEEDS_ATTENTION") p.push("Refund refused: " + (r.refundMessage || "see the orders log"));
        if (r.pointsState === "NEEDS_ATTENTION") p.push("Loyalty points refused: " + (r.pointsMessage || "")
            + " (the refund waits until the points are settled)");
        if (r.restockState === "FAILED") p.push("Restock failed: " + (r.restockMessage || "check catalogue stock"));
        if (r.restockState === "IN_PROGRESS" && stale(r)) p.push("Restock interrupted: check catalogue stock");
        if (r.replacementState === "OUT_OF_STOCK") p.push("Replacement waiting: " + (r.replacementMessage || "out of stock"));
        if (r.replacementState === "REPLACEMENT_CANCELLED") p.push("Replacement order " + r.cancelledReplacementOrderId + " was cancelled");
        if (r.replacementState === "SENDING" && stale(r)) p.push("Replacement interrupted while being sent");
        return p;
    }

    function sockName(id) {
        if (!state.socks[id]) {
            state.socks[id] = api("GET", "/api/catalogue/" + encodeURIComponent(id)).then(function (s) { return s.name; },
                function () { return $.Deferred().resolve(id).promise(); });
        }
        return state.socks[id];
    }

    function orderOf(id) {
        if (!state.orders[id]) state.orders[id] = api("GET", "/api/orders/" + id);
        return state.orders[id];
    }

    function act(r, action, query, confirmText) {
        if (confirmText && !window.confirm(confirmText)) return;
        api("POST", "/api/returns/" + r.id + "/" + action + (query ? "?" + query : "")).done(function (after) {
            message("success", "Return #" + r.id.slice(-6) + ": " + after.status.toLowerCase().replace("_", " ")
                + (after.refundState === "ISSUED" ? ", refund issued" : "")
                + (after.replacementOrderId ? ", replacement order " + after.replacementOrderId : ""));
            load();
        }).fail(function (x) {
            message("danger", "Return #" + r.id.slice(-6) + ": " + errorOf(x));
            load();
        });
    }

    function button(text, kind, onClick) {
        return $('<button type="button" class="btn btn-sm"></button>').addClass('btn-' + kind).text(text).attr('data-action', text)
            .on('click', onClick);
    }

    function actionsFor(r, box) {
        if (r.status === "REQUESTED") {
            box.append(button("Approve", "success", function () { act(r, "approve"); }));
        }
        if (r.status === "APPROVED" || r.status === "SENT_BACK") {
            var restock = $('<label class="checkbox-inline"></label>').append($('<input type="checkbox" class="restock" checked>'))
                .append(document.createTextNode(' Can be sold again (put back in stock)'));
            // Our mistake (damaged, wrong, not as described): if the whole order is then back, shipping is refunded too.
            var fault = $('<label class="checkbox-inline"></label>').append($('<input type="checkbox" class="shop-fault">')
                .prop('checked', $.inArray(r.reason, ["DAMAGED", "WRONG_ITEM", "NOT_AS_DESCRIBED"]) >= 0))
                .append(document.createTextNode(' Our mistake (refund shipping if the whole order is back)'));
            box.append(button("Mark received", "primary", function () {
                act(r, "received", "restock=" + (restock.find('input').is(':checked') ? "true" : "false")
                    + "&shopFault=" + (fault.find('input').is(':checked') ? "true" : "false"));
            })).append(restock).append(fault).append('<br>');
        }
        if (r.status === "REQUESTED" || r.status === "APPROVED" || r.status === "SENT_BACK") {
            box.append(button("Reject", "danger", function () {
                var reason = window.prompt("Reason for the customer (optional):", "");
                if (reason === null) return;
                act(r, "reject", reason ? "reason=" + encodeURIComponent(reason.slice(0, 500)) : "");
            }));
        }
        if (r.refundState === "NEEDS_ATTENTION") {
            if (r.refundAmount > 0) box.append(button("Retry refund", "warning", function () { act(r, "refund"); }));
            box.append(button("Refunded by hand", "default", function () {
                act(r, "refunded", "", "Record that " + money(r.refundAmount, r.currency) + " was paid back by hand?");
            }));
        }
        if (r.pointsState === "NEEDS_ATTENTION") {
            box.append(button("Retry points", "warning", function () { act(r, "points"); }));
            box.append(button("Points settled by hand", "default", function () { act(r, "points", "done=true"); }));
        }
        if (r.restockState === "FAILED" || (r.restockState === "IN_PROGRESS" && stale(r))) {
            box.append(button("Retry restock", "warning", function () {
                act(r, "restock", "", "Check catalogue stock first: part of it may already have been added. Retry?");
            }));
            box.append(button("Restocked by hand", "default", function () { act(r, "restock", "done=true"); }));
        }
        var waiting = r.replacementState === "OUT_OF_STOCK" || r.replacementState === "REPLACEMENT_CANCELLED"
            || (r.replacementState === "SENDING" && stale(r));
        if (r.type === "REPLACEMENT" && r.status === "RECEIVED" && waiting) {
            box.append(button("Send replacement", "primary", function () { act(r, "replace"); }));
            box.append(button("Refund instead", "warning", function () {
                act(r, "refund-instead", "", "Refund this replacement instead of sending it?");
            }));
        }
    }

    function card(r) {
        var statusKind = {REQUESTED: "warning", APPROVED: "info", SENT_BACK: "info", RECEIVED: "primary", REFUNDED: "success",
            REPLACED: "success", REJECTED: "default", CANCELLED: "default"}[r.status] || "default";
        var panel = $('<div class="panel panel-default return-card"></div>').attr('data-id', r.id).attr('data-status', r.status);
        var heading = $('<div class="panel-heading"></div>')
            .append($('<strong></strong>').text((r.type === "REPLACEMENT" ? "Replacement" : "Refund") + " #" + r.id.slice(-6)))
            .append($('<span class="label"></span>').addClass('label-' + statusKind).text(r.status.replace("_", " ")))
            .append($('<span class="meta"></span>').text("  requested " + when(r.createdAt) + " · order " + r.orderId));
        var body = $('<div class="panel-body"></div>');
        var who = $('<p class="customer"></p>').text("Order " + r.orderId);
        orderOf(r.orderId).done(function (o) {
            who.text((o.customer ? o.customer.firstName + " " + o.customer.lastName + " · " : "") + "order of " + when(o.date)
                + " · total " + money(o.total, o.currency) + (o.couponCode ? " · coupon " + o.couponCode : "")
                + (o.pointsRedeemed ? " · " + o.pointsRedeemed + " points spent" : "") + (o.replacementFor ? " · a free replacement" : ""));
        });
        body.append(who);
        var table = $('<table class="table table-condensed"><thead><tr><th>Sock</th><th>Quantity</th><th>Unit price</th></tr></thead><tbody></tbody></table>');
        $.each(r.items || [], function (i, l) {
            var name = $('<td></td>').text(l.itemId);
            sockName(l.itemId).done(function (n) { name.text(n); });
            table.find('tbody').append($('<tr></tr>').append(name).append($('<td></td>').text(l.quantity))
                .append($('<td></td>').text(money(l.unitPrice, r.currency))));
        });
        body.append(table);
        body.append($('<p></p>').text("Reason: " + r.reason + (r.comment ? " - " + r.comment : "")));
        if (r.returnTrackingNumber || r.sentBackAt) {
            body.append($('<p></p>').text("Sent back " + when(r.sentBackAt) + (r.returnCarrier ? " with " + r.returnCarrier : "")
                + (r.returnTrackingNumber ? ", tracking " + r.returnTrackingNumber : "")));
        }
        var states = $('<p class="states"></p>');
        var tag = function (text, kind) { states.append($('<span class="label"></span>').addClass('label-' + kind).text(text)); };
        if (r.type === "RETURN") {
            tag(r.priced ? "Refund " + money(r.refundAmount, r.currency) : "Expected refund " + money(r.estimatedRefund, r.currency),
                r.refundState === "ISSUED" ? "success" : "default");
            if (r.refundState) tag("refund " + r.refundState.toLowerCase().replace("_", " "), r.refundState === "NEEDS_ATTENTION" ? "danger" : "default");
            if (r.shippingRefunded > 0) tag("incl. shipping " + money(r.shippingRefunded, r.currency), "default");
            if (r.pointsShortfallDeducted > 0) tag("less " + money(r.pointsShortfallDeducted, r.currency) + " for spent points", "warning");
            if (r.shopFault !== undefined && r.shopFault !== null) tag(r.shopFault ? "our mistake" : "not our mistake", "default");
            if (r.couponReturned) tag("coupon " + r.couponReturned + " given back", "default");
            if (r.pointsReturned || r.pointsTakenBack) tag("points +" + (r.pointsReturned || 0) + " / -" + (r.pointsTakenBack || 0)
                + (r.pointsState ? " (" + r.pointsState.toLowerCase().replace("_", " ") + ")" : ""), r.pointsState === "NEEDS_ATTENTION" ? "danger" : "default");
        }
        if (r.restockState) tag("restock " + r.restockState.toLowerCase().replace("_", " "), r.restockState === "FAILED" ? "danger" : "default");
        if (r.replacementState) tag("replacement " + r.replacementState.toLowerCase().replace(/_/g, " "), "default");
        if (r.replacementOrderId) tag("replacement order " + r.replacementOrderId, "success");
        if (r.rejectReason) tag("rejected: " + r.rejectReason, "default");
        body.append(states);
        $.each(problems(r), function (i, p) { body.append($('<p class="problem"></p>').append('<i class="fa fa-exclamation-triangle"></i> ').append(document.createTextNode(p))); });
        var actions = $('<div class="actions"></div>');
        actionsFor(r, actions);
        body.append(actions);
        return panel.append(heading).append(body);
    }

    function render() {
        var list = $.grep(state.returns, function (r) {
            switch (state.filter) {
                case "ACTION": return needsAction(r);
                case "ALL": return true;
                case "DONE": return $.inArray(r.status, ["REFUNDED", "REPLACED", "REJECTED", "CANCELLED"]) >= 0;
                default: return r.status === state.filter;
            }
        }).reverse(); // newest first
        $('#countAction').text($.grep(state.returns, needsAction).length || "");
        var box = $('#returns').empty();
        if (!list.length) box.append($('<p class="empty"></p>').text("Nothing here."));
        $.each(list, function (i, r) { box.append(card(r)); });
    }

    function load() {
        api("GET", "/api/returns").done(function (list) {
            state.returns = list || [];
            state.orders = {};
            render();
        }).fail(function (x) {
            if (x.status === 401 || x.status === 403) {
                signOut();
            }
            message("danger", errorOf(x));
        });
    }

    function signedIn() {
        $('#signIn').addClass('hidden');
        $('#desk, #signOut').removeClass('hidden');
        load();
    }

    function signOut() {
        try { window.sessionStorage.removeItem(TOKEN_KEY); } catch (e) {}
        $('#desk, #signOut').addClass('hidden');
        $('#signIn').removeClass('hidden');
        $('#returns').empty();
    }

    $(function () {
        $('#signInButton').on('click', function () {
            var t = $.trim($('#token').val());
            if (!t) return message("warning", "Enter the admin token.");
            try { window.sessionStorage.setItem(TOKEN_KEY, t); } catch (e) {}
            $('#token').val('');
            api("GET", "/api/returns?status=REQUESTED").done(function () {
                message("", "");
                signedIn();
            }).fail(function (x) {
                signOut();
                message("danger", errorOf(x));
            });
        });
        $('#token').on('keydown', function (e) { if (e.which === 13) $('#signInButton').click(); });
        $('#signOut').on('click', function () { signOut(); message("info", "Signed out."); });
        $('#reload').on('click', load);
        $('#filters li[data-filter] a').on('click', function (e) {
            e.preventDefault();
            $('#filters li').removeClass('active');
            state.filter = $(this).parent().addClass('active').attr('data-filter');
            render();
        });
        if (token()) signedIn();
    });
}(jQuery));
