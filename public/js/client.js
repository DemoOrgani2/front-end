function login() {
    clearOrderUpdatesCache(); // never another customer's orders, even for a minute
    var username = $('#username-modal').val();
    var password = $('#password-modal').val();
    $.ajax({
        url: "login",
        type: "GET",
        async: false,
        success: function (data, textStatus, jqXHR) {
            $("#login-message").html('<div class="alert alert-success">Login successful.</div>');
            console.log('posted: ' + textStatus);
            console.log("logged_in cookie: " + $.cookie('logged_in'));
            setTimeout(function(){
                location.reload();
            }, 1500);
        },
        error: function (jqXHR, textStatus, errorThrown) {
            $("#login-message").html('<div class="alert alert-danger">Invalid login credentials.</div>');
            console.log('error: ' + JSON.stringify(jqXHR));
            console.log('error: ' + textStatus);
            console.log('error: ' + errorThrown);
        },
        beforeSend: function (xhr) {
            xhr.setRequestHeader("Authorization", "Basic " + btoa(username + ":" + password));
        }
    });
    return false;
}

function register() {
    var username = $('#register-username-modal').val();
    var email = $('#register-email-modal').val();
    var password = $('#register-password-modal').val();
    var firstName = $('#register-first-modal').val();
    var lastName = $('#register-last-modal').val();
    var postvals = JSON.stringify({
		"username": username,
		"password": password,
		"email": email,
		"firstName": firstName,
		"lastName": lastName
	});
	console.log(postvals);
    $.ajax({
        url: "register",
        type: "POST",
        async: false,
	data: postvals,
        success: function (data, textStatus, jqXHR) {
            $("#registration-message").html('<div class="alert alert-success">Registration and login successful.</div>');
            console.log('posted: ' + textStatus);
            console.log("logged_in cookie: " + $.cookie('logged_in'));
            setTimeout(function(){
                location.reload();
            }, 1500);
        },
        error: function (jqXHR, textStatus, errorThrown) {
            $("#registration-message").html('<div class="alert alert-danger">There was a problem with your registration: ' + errorThrown + '</div>');
            console.log('error: ' + JSON.stringify(jqXHR));
            console.log('error: ' + textStatus);
            console.log('error: ' + errorThrown);
        },
    });
    return false;
}

function logout() {
    try { window.sessionStorage.removeItem("pendingWishlist"); } catch (e) {}
    clearOrderUpdatesCache();
    $.removeCookie('logged_in');
    location.reload();
}

function setNewPageSize(value) {
    location.search = $.query.set("page", 1).set("size", value);
}

function setNewPage(value) {
    location.search = $.query.set("page", value);
}

function setNewTags(value) {
    location.search = $.query.set("tags", value);
}

function resetTags() {
    location.search = $.query.remove("tags");
}

// Buy now: the sock and quantity being bought on their own (basket.html?buyNow=<id>&quantity=<n>), or null for the
// basket. The basket (and its coupon) is never changed by a buy-now order.
function buyNowFromPage() {
    if (typeof $.query === "undefined") {
        return null;
    }
    var id = String($.query.get('buyNow') || "");
    if (!/^[A-Za-z0-9-]{1,40}$/.test(id)) {
        return null;
    }
    var quantity = parseInt($.query.get('quantity'), 10);
    return {itemId: id, quantity: quantity >= 1 ? quantity : 1};
}

// Product page: check out this one sock now, leaving the basket as it is.
function buyNow(id, quantity) {
    if (!$.cookie('logged_in')) {
        // Log in first; the product page stays where it is.
        $('#login-modal').modal('show');
        return false;
    }
    location.href = "basket.html?buyNow=" + encodeURIComponent(id) + "&quantity=" + encodeURIComponent(quantity || 1);
    return false;
}

function order(buyNow) {
    if (!$.cookie('logged_in')) {
        $("#user-message").html('<div class="alert alert-danger alert-dismissible" role="alert"><button type="button" class="close" data-dismiss="alert" aria-label="Close"><span aria-hidden="true">&times;</span></button> You must be logged in to place an order.</div>');
        return false;
    }

    var success = false;
    var coupon = getAppliedCoupon();
    $.ajax({
        url: "orders",
        type: "POST",
        async: false,
        contentType: "application/json; charset=utf-8",
        // The total the basket showed (in the shopper's currency): orders refuses the order if it would charge more or less.
        data: JSON.stringify($.extend(coupon ? {"coupon": coupon} : {},
            buyNow ? {"buyNow": {"itemId": buyNow.itemId, "quantity": buyNow.quantity}} : {},
            window.shownOrderTotal != null ? {"expectedTotal": window.shownOrderTotal.toFixed(2)} : {},
            window.shownPoints > 0 ? {"points": window.shownPoints} : {})),
        success: function (data, textStatus, jqXHR) {
            if (jqXHR.status == 201) {
                console.log("Order placed.");
                $("#user-message").html('<div class="alert alert-success alert-dismissible" role="alert"><button type="button" class="close" data-dismiss="alert" aria-label="Close"><span aria-hidden="true">&times;</span></button> Order placed.<span class="msg"></span></div>');
                var placed = null;
                try {
                    placed = typeof data === "string" ? JSON.parse(data) : data;
                } catch (e) {}
                var saved = memberSavingsOf(placed);
                if (saved > 0) {
                    $("#user-message .msg").text(" You saved " + formatMoney(saved, placed.currency) + " with Premium.");
                }
                // The basket form then goes to the order history: carry the confirmation over to that page.
                setFlash("Order placed." + (saved > 0 ? " You saved " + formatMoney(saved, placed.currency) + " with Premium." : "")
                    + (buyNow ? " Your basket was not changed." : ""));
                clearAppliedCoupon();
                if (orderIdOf(placed)) {
                    markOrdersSeen([placed]); // its later updates are pointed out
                }
                if (!buyNow) {
                    deleteCart();
                }
                success = true;
            }
        },
        error: function (jqXHR, textStatus, errorThrown) {
            console.log('error: ' + jqXHR.responseText);
            var message = errorThrown;
            try {
                message = JSON.parse(jqXHR.responseText).message || message;
            } catch (e) {}
            // 406: refused (out of stock, coupon, renewal); 429: too many attempts; 503: stock could not be checked,
            // or the payment could not be confirmed (the order is then on hold).
            if (jqXHR.status == 406 || jqXHR.status == 409 || jqXHR.status == 429 || jqXHR.status == 503) {
                $("#user-message").html('<div class="alert alert-danger alert-dismissible" role="alert"><button type="button" class="close" data-dismiss="alert" aria-label="Close"><span aria-hidden="true">&times;</span></button> Error placing order. <span class="msg"></span></div>');
                $("#user-message .msg").text(message);
            }
        }
    });
    return success;
}

// Coupon applied on the basket page; kept for the browser session so it survives basket updates. A buy-now checkout
// keeps its own, so it neither uses nor clears the basket's coupon.
function couponStorageKey() {
    return buyNowFromPage() ? "buyNowCoupon" : "coupon";
}

function getAppliedCoupon() {
    try {
        return window.sessionStorage.getItem(couponStorageKey()) || "";
    } catch (e) {
        return "";
    }
}

function setAppliedCoupon(code) {
    try {
        window.sessionStorage.setItem(couponStorageKey(), code);
    } catch (e) {}
}

function clearAppliedCoupon() {
    try {
        window.sessionStorage.removeItem(couponStorageKey());
    } catch (e) {}
}

// Formats an order's coupon for display, e.g. "SAVE5 ($5.00 off)" or "WELCOME10 (10% off)".
function describeCoupon(order) {
    if (!order || !order.couponCode) {
        return "";
    }
    var value = order.couponValue || 0;
    var what = order.couponType === "PERCENTAGE" ? (+value.toFixed(2)) + "% off" : formatMoney(value, order.currency) + " off";
    return order.couponCode + " (" + what + ")";
}

// ---- Currencies ----
// The shopper picks a currency (the "currency" cookie). Catalogue and cart prices are in US dollars and are converted
// here with the rates the orders service prices orders with (window.SHOP_CURRENCIES, from /currencies.js), by the
// same rule (Currency.convert), so the prices shown are the prices charged. Orders keep the currency they were
// placed in: show their amounts with formatMoney(amount, order.currency).
function shopCurrencies() {
    return (window.SHOP_CURRENCIES && window.SHOP_CURRENCIES.currencies) || [{code: "USD", rate: "1"}];
}

function shopRate(code) {
    var found = $.grep(shopCurrencies(), function (c) { return c.code === code; })[0];
    return found ? found.rate : null;
}

function shopCurrency() {
    var m = /(?:^|;\s*)currency=([A-Z]{3})(?:;|$)/.exec(document.cookie);
    var code = m ? m[1] : "USD";
    return shopRate(code) ? code : "USD";
}

// Remembers the shopper's currency (the server sets the cookie, and saves it with a logged-in customer's account so
// it follows them to other devices). Returns a promise.
function setShopCurrency(code) {
    return $.ajax({url: "/currency", type: "POST", dataType: "json", contentType: "application/json; charset=utf-8",
        data: JSON.stringify({currency: code})}).fail(function (jqXHR) {
        // Only if the shop could not be reached: a currency it refused is not remembered.
        if (jqXHR.status === 0) {
            document.cookie = "currency=" + encodeURIComponent(code) + "; path=/; max-age=31536000; SameSite=Lax";
        }
    });
}

// A catalogue price (US dollars) in the shopper's currency, as a number of the currency's units.
function toShopCurrency(usd) {
    return Currency.convert(usd, shopRate(shopCurrency()));
}

// Formats an amount in the given currency (default: the shopper's), e.g. "$12.50", "€11.50", "₹1,084.67".
function formatMoney(amount, code) {
    return Currency.format(amount, code || shopCurrency());
}

// A catalogue price (US dollars), converted and formatted in the shopper's currency.
function catalogueMoney(usd) {
    return formatMoney(toShopCurrency(usd));
}

// The currency picker in the top bar (topbar.html calls this once it is loaded). Changing it reloads the page.
function renderCurrencySelect() {
    var select = $('#currency-select').empty();
    if (shopCurrencies().length < 2) {
        select.closest('li').hide();
        return;
    }
    $.each(shopCurrencies(), function (i, c) {
        select.append($('<option></option>').val(c.code).text(Currency.symbol(c.code) + ' ' + c.code)
            .attr('title', Currency.name(c.code)));
    });
    select.val(shopCurrency()).off('change').on('change', function () {
        setShopCurrency($(this).val()).always(function () {
            location.reload();
        });
    });
    select.closest('li').show();
}

// ---- Premium membership ----
// Status comes from /membership (the orders service decides who is a member and what they pay);
// the amounts shown here are previews computed the same way: percent of the price, rounded to cents.
var membershipRequest = null;

function getMembership(refresh) {
    if (!membershipRequest || refresh) {
        membershipRequest = $.ajax({url: "/membership", type: "GET", dataType: "json", cache: false});
    }
    return membershipRequest;
}

function memberDiscountOf(amount, percent) {
    var cents = Math.round((Number(amount) || 0) * 100);
    return Math.round(cents * (percent || 10) / 100) / 100;
}

function memberPriceOf(amount, percent) {
    return Math.round(((Number(amount) || 0) - memberDiscountOf(amount, percent)) * 100) / 100;
}

// Splits a discount (in cents) across lines in proportion to their amounts, so the per-line discounts add up
// exactly to the total (largest remainder goes first). Returns cents per line.
function allocateDiscount(lineCents, discountCents) {
    var total = lineCents.reduce(function (a, b) { return a + b; }, 0);
    if (total <= 0 || discountCents <= 0) {
        return lineCents.map(function () { return 0; });
    }
    var shares = lineCents.map(function (c, i) {
        var exact = c * discountCents / total;
        return {i: i, cents: Math.floor(exact), rest: exact - Math.floor(exact)};
    });
    var left = discountCents - shares.reduce(function (a, s) { return a + s.cents; }, 0);
    shares.slice().sort(function (a, b) { return b.rest - a.rest || a.i - b.i; }).forEach(function (s) {
        if (left > 0) {
            s.cents++;
            left--;
        }
    });
    return shares.map(function (s) { return s.cents; });
}

// A one-time message shown on the next page (e.g. after placing an order).
function setFlash(text, kind) {
    try {
        window.sessionStorage.setItem("flash", text);
        window.sessionStorage.setItem("flashKind", kind === "danger" ? "danger" : "success");
    } catch (e) {}
}

function showFlash(target) {
    var text = null, kind = "success";
    try {
        text = window.sessionStorage.getItem("flash");
        kind = window.sessionStorage.getItem("flashKind") === "danger" ? "danger" : "success";
        window.sessionStorage.removeItem("flash");
        window.sessionStorage.removeItem("flashKind");
    } catch (e) {}
    if (text) {
        $(target).empty().append($('<div class="alert alert-' + kind + ' alert-dismissible" role="alert"></div>')
            .append('<button type="button" class="close" data-dismiss="alert" aria-label="Close"><span aria-hidden="true">&times;</span></button> ')
            .append(document.createTextNode(text)));
    }
}

function describeMembershipEnd(m) {
    if (!m || !m.expiresAt) {
        return "";
    }
    var date = new Date(m.expiresAt).toLocaleDateString();
    return m.autoRenew ? "Renews on " + date + " for " + formatMoney(m.fee, "USD") + "." : "Ends on " + date + ".";
}

// Savings recorded on a placed order: member discount plus the shipping that was not charged.
function memberSavingsOf(order) {
    // Returned items no longer count as saved; an order returned in full saved nothing (as orders counts it).
    if (!order || !order.member || order.status === "CANCELLED" || order.fullyReturned) {
        return 0;
    }
    var member = Math.max(0, Math.round((order.memberDiscount || 0) * 100) - Math.round((order.returnedMemberDiscount || 0) * 100));
    return (member + Math.round((order.shippingWaived || 0) * 100)) / 100;
}

function joinPremium() {
    return $.ajax({url: "/membership", type: "POST", dataType: "json", data: "{}",
        contentType: "application/json; charset=utf-8"}).done(function (m) {
        membershipRequest = $.Deferred().resolve(m).promise();
    });
}

function cancelPremium() {
    return $.ajax({url: "/membership", type: "DELETE", dataType: "json"}).done(function (m) {
        membershipRequest = $.Deferred().resolve(m).promise();
    });
}

function membershipError(jqXHR) {
    return (jqXHR && jqXHR.responseJSON && jqXHR.responseJSON.message) || "Could not update your membership. Please try again.";
}

// Product prices: add the member price under every element with class "price" and a data-price attribute (the
// catalogue price, in US dollars). Both are shown in the shopper's currency.
function showMemberPrices(root) {
    getMembership().done(function (m) {
        $(root || document).find('.price[data-price]').not('.member-priced').each(function () {
            var el = $(this).addClass('member-priced');
            var price = toShopCurrency(Number(el.attr('data-price')));
            var memberPrice = formatMoney(memberPriceOf(price, m.discountPercent));
            if (m.member) {
                el.empty()
                    .append($('<del class="text-muted"></del>').text(formatMoney(price)))
                    .append(' ')
                    .append($('<span class="member-price text-success"></span>').text(memberPrice))
                    .append($('<br><small class="text-success"><i class="fa fa-star"></i> Your Premium price</small>'));
            } else {
                el.append($('<br>')).append($('<small class="premium-teaser text-muted"></small>')
                    .append('<i class="fa fa-star-o"></i> ')
                    .append(document.createTextNode(memberPrice + ' with Premium')));
            }
        });
    });
}

// Top bar: a Premium badge for members, a "Join Premium" link otherwise.
function showMembershipStatus() {
    getMembership().done(function (m) {
        var li = $('#premium-status').empty();
        var link = $('<a href="customer-membership.html"></a>');
        if (m.member) {
            link.append('<span class="label label-warning"><i class="fa fa-star"></i> Premium member</span>');
            if (m.savings > 0) {
                link.append($('<span></span>').text(' saved ' + formatMoney(m.savings, "USD")));
            }
        } else {
            link.append('<i class="fa fa-star-o"></i> ')
                .append(document.createTextNode(m.loggedIn ? 'Join Premium' : 'Premium: ' + m.discountPercent + '% off + free shipping'));
        }
        li.append(link).show();
    });
}

function deleteCart() {
    $.ajax({
        url: "cart",
        type: "DELETE",
        async: true,
        success: function (data, textStatus, jqXHR) {
            console.log("Cart deleted.");
        },
        error: function (jqXHR, textStatus, errorThrown) {
            console.log('error: ' + JSON.stringify(jqXHR));
            console.log('error: ' + textStatus);
            console.log('error: ' + errorThrown);
        }
    });
}

function addToCart(id) {
    console.log("Sending request to add to cart: " + id);
    $.ajax({
        url: "cart",
        type: "POST",
        data: JSON.stringify({"id": id}),
        success: function (data, textStatus, jqXHR) {
            console.log('Item added: ' + id + ', ' + textStatus);
            location.reload();
        },
        error: function (jqXHR, textStatus, errorThrown) {
            console.error('Could not add item: ' + id + ', due to: ' + textStatus + ' | ' + errorThrown);
            if (jqXHR.status == 409) {
                var message = "This item is out of stock.";
                try {
                    message = JSON.parse(jqXHR.responseText).message || message;
                } catch (e) {}
                alert(message);
            }
        }
    });
}

// ---- Wishlist (registered customers) ----
function addToWishlist(id) {
    return $.ajax({url: "/wishlist", type: "POST", dataType: "json", contentType: "application/json; charset=utf-8",
        data: JSON.stringify({id: id})});
}

function removeFromWishlist(id) {
    return $.ajax({url: "/wishlist/" + encodeURIComponent(id), type: "DELETE", dataType: "json"});
}

function moveWishlistToCart(id, quantity) {
    return $.ajax({url: "/wishlist/" + encodeURIComponent(id) + "/cart", type: "POST", dataType: "json",
        data: JSON.stringify({quantity: quantity || 1}), contentType: "application/json; charset=utf-8"});
}

// "Save for later" in the basket: onto the wishlist, then out of the basket.
function saveForLater(id) {
    return $.ajax({url: "/wishlist/from-cart/" + encodeURIComponent(id), type: "POST", dataType: "json", data: "{}",
        contentType: "application/json; charset=utf-8"});
}

// A product saved by a visitor is kept here until they log in, then saved (see savePendingWishlist).
var PENDING_WISHLIST = "pendingWishlist";

// The heart buttons on product cards and pages. Visitors are asked to log in, and the product is saved once they have.
function saveToWishlist(id, button) {
    if (!$.cookie('logged_in')) {
        rememberPendingWishlist(id);
        $('#login-modal').modal('show');
        return false;
    }
    addToWishlist(id).done(function (r) {
        if (button) {
            $(button).addClass('on-wishlist').attr('title', 'On your wishlist').find('i').removeClass('fa-heart-o').addClass('fa-heart');
        }
        renderWishlistLink();
    }).fail(function (jqXHR) {
        alert((jqXHR.responseJSON && jqXHR.responseJSON.message) || 'Could not save it to your wishlist.');
    });
    return false;
}

// After logging in: save the product the visitor wanted to save. Returns a promise of the product id (or nothing).
// Kept for 15 minutes, in this tab only, and dropped at logout: so it is saved for the visitor who clicked, not for
// whoever logs in on this tab later.
function rememberPendingWishlist(id) {
    try { window.sessionStorage.setItem(PENDING_WISHLIST, JSON.stringify({id: id, at: Date.now()})); } catch (e) {}
}

function savePendingWishlist() {
    var id = null;
    try {
        var pending = JSON.parse(window.sessionStorage.getItem(PENDING_WISHLIST) || "null");
        id = pending && typeof pending.id === "string" && Date.now() - pending.at < 15 * 60 * 1000 ? pending.id : null;
        if (pending && !id) window.sessionStorage.removeItem(PENDING_WISHLIST);
    } catch (e) {}
    var done = $.Deferred();
    if (!id || !$.cookie('logged_in')) {
        return done.resolve(null).promise();
    }
    try { window.sessionStorage.removeItem(PENDING_WISHLIST); } catch (e) {}
    addToWishlist(id).done(function (r) {
        setFlash(r.message || 'Saved to your wishlist.');
        showFlash('#user-message');
        renderWishlistLink();
        done.resolve(id);
    }).fail(function () { done.resolve(null); });
    return done.promise();
}

// The top bar's "Wishlist (N)" link, for logged-in customers.
function renderWishlistLink() {
    var li = $('#wishlist-link');
    if (!li.length || !$.cookie('logged_in')) {
        return;
    }
    $.ajax({url: "/wishlist/count", dataType: "json", cache: false}).done(function (r) {
        li.empty().append($('<a href="customer-wishlist.html"></a>').append('<i class="fa fa-heart"></i> ')
            .append(document.createTextNode('Wishlist' + (r.count ? ' (' + r.count + ')' : '')))).show();
    });
}

// The product page's wishlist button: "Save to wishlist", or "On your wishlist" once saved. Visitors who are not
// logged in are asked to log in (the wishlist is for registered customers).
function showWishlistButton(id) {
    var button = $('#buttonWishlist');
    var saved = function () {
        button.empty().append('<i class="fa fa-heart"></i> On your wishlist').addClass('on-wishlist')
            .attr('href', 'customer-wishlist.html').off('click');
    };
    button.off('click').on('click', function (e) {
        e.preventDefault();
        if (!$.cookie('logged_in')) {
            rememberPendingWishlist(id);
            $('#login-modal').modal('show');
            return;
        }
        addToWishlist(id).done(function () {
            saved();
            renderWishlistLink();
        }).fail(function (jqXHR) {
            alert((jqXHR.responseJSON && jqXHR.responseJSON.message) || 'Could not save it to your wishlist.');
        });
    });
    if ($.cookie('logged_in')) {
        // A save the shopper started before logging in is finished first.
        savePendingWishlist().always(function () {
            $.ajax({url: "/wishlist", dataType: "json", cache: false}).done(function (items) {
                if ($.grep(items, function (w) { return w.itemId === id; }).length) {
                    saved();
                }
            });
        });
    }
}

// Stock shown to shoppers: "Out of stock", "Only N left" (a few left) or "In stock".
var LOW_STOCK = 5;

function stockLabel(count) {
    if (!(count > 0)) {
        return $('<span class="label label-danger stock-label">Out of stock</span>');
    }
    if (count <= LOW_STOCK) {
        return $('<span class="label label-warning stock-label"></span>').text('Only ' + count + ' left');
    }
    return $('<span class="label label-success stock-label">In stock</span>');
}

// "Buy now" badge for an order bought on its own (not from the basket), or nothing.
function buyNowLabel(order) {
    return order && order.buyNow === true
        ? $('<span class="label label-info buy-now-label" title="Bought with Buy now, not from the basket"><i class="fa fa-bolt"></i> Buy now</span>')
        : $();
}

// Order tracking: Pending (payment being confirmed) > Confirmed (paid, waiting to ship) > Shipped > Delivered, or
// Cancelled. Orders works this out (trackingStatus, tracking); the same rules apply here if it is missing.
var TRACKING_STEPS = [
    // hint: shown under a step not reached yet
    {status: "PENDING", label: "Pending", icon: "fa-clock-o", hint: "Order received"},
    {status: "CONFIRMED", label: "Confirmed", icon: "fa-check", hint: "Payment being checked"},
    {status: "SHIPPED", label: "Shipped", icon: "fa-truck", hint: "Not shipped yet"},
    {status: "DELIVERED", label: "Delivered", icon: "fa-home", hint: "Not delivered yet"}
];

function trackingStatusOf(order) {
    if (!order) {
        return "CONFIRMED";
    }
    if (order.trackingStatus) {
        return order.trackingStatus;
    }
    if (order.status === "CANCELLED") return "CANCELLED";
    if (order.status === "PAYMENT_UNCONFIRMED") return "PENDING";
    if (order.deliveredAt) return "DELIVERED";
    if (order.shipment) return "SHIPPED";
    return "CONFIRMED";
}

// Dates from orders look like 2026-12-28T10:50:15.017+0000; some browsers need the offset as +00:00.
function parseOrderDate(s) {
    if (!s) {
        return null;
    }
    var d = new Date(String(s).replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
    return isNaN(d.getTime()) ? null : d;
}

function formatOrderTime(s) {
    var d = parseOrderDate(s);
    return d ? d.toLocaleString() : "";
}

// The progress tracker: each step reached is ticked with its time, the current one highlighted; a cancelled order
// shows the steps it reached, then Cancelled.
function renderOrderTracking(container, order) {
    var status = trackingStatusOf(order);
    var reached = {};
    $.each(order.tracking || [], function (i, e) {
        reached[e.status] = e.at || true;
    });
    var cancelled = status === "CANCELLED";
    var list = $('<ol class="order-tracking"></ol>').attr('data-status', status);
    $.each(TRACKING_STEPS, function (i, step) {
        var at = reached[step.status];
        var state = step.status === status ? "current" : at ? "done" : cancelled ? "skipped" : "upcoming";
        if (cancelled && !at) {
            return; // not reached before it was cancelled: Cancelled takes its place below
        }
        list.append($('<li></li>').addClass(state).attr('data-step', step.status)
            .append($('<span class="step-icon"></span>').append($('<i class="fa"></i>').addClass(state === "done" ? "fa-check" : step.icon)))
            .append($('<span class="step-label"></span>').text(step.label))
            .append($('<span class="step-time"></span>').text(at && at !== true ? formatOrderTime(at) : step.hint)));
    });
    if (cancelled) {
        list.append($('<li class="cancelled current" data-step="CANCELLED"></li>')
            .append('<span class="step-icon"><i class="fa fa-times"></i></span>')
            .append($('<span class="step-label"></span>').text("Cancelled"))
            .append($('<span class="step-time"></span>').text(reached.CANCELLED && reached.CANCELLED !== true
                ? formatOrderTime(reached.CANCELLED) : "")));
    }
    $(container).empty().append(list);
}

// Order history: a compact progress bar (one dot per step reached; red when cancelled).
function trackingDots(order) {
    var status = trackingStatusOf(order);
    var reached = $.map(order.tracking || [], function (e) { return e.status; });
    var box = $('<span class="tracking-dots"></span>').attr('data-status', status)
        .attr('title', $.map(reached, function (s) { return s.charAt(0) + s.slice(1).toLowerCase(); }).join(' > '));
    $.each(TRACKING_STEPS, function (i, step) {
        var on = reached.indexOf(step.status) >= 0;
        box.append($('<span class="dot"></span>').toggleClass('on', on).toggleClass('current', step.status === status));
    });
    if (status === "CANCELLED") {
        box.addClass('cancelled');
    }
    return box;
}

// Order updates: the shop remembers (in this browser) each order's status as the customer last saw it, and points
// out orders that have moved on since (shipped, delivered, cancelled, confirmed). Nothing is sent anywhere.
var ORDER_SEEN_KEY = "orderTrackingSeen";

// An order's id: its own field, or the end of its self link (lists from orders carry only the link).
function orderIdOf(o) {
    if (!o) return null;
    if (o.id) return String(o.id);
    var href = o._links && o._links.self && o._links.self.href;
    return href ? String(href).split("/").pop() : null;
}

function readSeenOrders() {
    try {
        var seen = JSON.parse(window.localStorage.getItem(ORDER_SEEN_KEY));
        if (!seen || typeof seen !== "object" || Array.isArray(seen)) {
            return null;
        }
        // Only order ids with one of the known statuses (anything else stored there is dropped).
        var clean = {};
        Object.keys(seen).forEach(function (id) {
            if (/^[A-Za-z0-9-]{1,64}$/.test(id) && typeof seen[id] === "string"
                    && /^(PENDING|CONFIRMED|SHIPPED|DELIVERED|CANCELLED)(@\d{1,15})?$/.test(seen[id])) {
                clean[id] = seen[id];
            }
        });
        return clean;
    } catch (e) {
        return null;
    }
}

function writeSeenOrders(seen) {
    try {
        var ids = Object.keys(seen);
        if (ids.length > 500) { // keep the most recent entries only
            ids.slice(0, ids.length - 500).forEach(function (id) { delete seen[id]; });
        }
        window.localStorage.setItem(ORDER_SEEN_KEY, JSON.stringify(seen));
    } catch (e) {}
}

// What counts as an order changing: its tracking status, or one of its return requests (returnsUpdatedAt).
function updateKeyOf(o) {
    var at = o && o.returnsUpdatedAt ? (parseOrderDate(o.returnsUpdatedAt) || {getTime: function () { return 0; }}).getTime() : 0;
    return trackingStatusOf(o) + (at ? "@" + at : "");
}

// The status part of an update key ("DELIVERED@1766..." -> "DELIVERED").
function statusOfKey(key) {
    return String(key || "").split("@")[0];
}

// The orders whose status changed since the customer last saw them. Orders seen for the first time are noted as
// they are, so the first visit (or a new browser) shows no updates.
function orderUpdates(orders) {
    var seen = readSeenOrders();
    var first = seen === null;
    seen = seen || {};
    var updates = [], changed = first;
    $.each(orders || [], function (i, o) {
        var id = orderIdOf(o);
        if (!id) return;
        var status = updateKeyOf(o);
        if (!Object.prototype.hasOwnProperty.call(seen, id)) {
            seen[id] = status;
            changed = true;
        } else if (seen[id] !== status) {
            updates.push({id: id, from: seen[id], status: status});
        }
    });
    if (changed) {
        writeSeenOrders(seen);
    }
    return updates;
}

function markOrdersSeen(orders) {
    var seen = readSeenOrders() || {};
    $.each(orders || [], function (i, o) {
        var id = orderIdOf(o);
        if (id) seen[id] = updateKeyOf(o);
    });
    writeSeenOrders(seen);
    clearOrderUpdatesCache(); // the next page asks again, so the link reflects what was just seen or placed
    $('#order-updates').hide();
}

// The top bar asks for the customer's orders at most once a minute per browser tab (not on every page view).
var ORDERS_CACHE_KEY = "orderUpdatesCache";
var ORDERS_CACHE_MS = 60000;

function cachedOrderUpdates() {
    var done = $.Deferred();
    try {
        var c = JSON.parse(window.sessionStorage.getItem(ORDERS_CACHE_KEY));
        if (c && Array.isArray(c.orders) && Date.now() - c.at < ORDERS_CACHE_MS && Date.now() >= c.at) {
            return done.resolve(c.orders).promise();
        }
    } catch (e) {}
    $.ajax({url: "/orders", dataType: "json", cache: false}).done(function (orders) {
        // Only what the updates need: ids and tracking status.
        var slim = $.map(orders || [], function (o) {
            var id = orderIdOf(o);
            return id ? {id: id, trackingStatus: trackingStatusOf(o), returnsUpdatedAt: o.returnsUpdatedAt || null} : null;
        });
        try { window.sessionStorage.setItem(ORDERS_CACHE_KEY, JSON.stringify({at: Date.now(), orders: slim})); } catch (e) {}
        done.resolve(slim);
    }).fail(function () { done.resolve([]); });
    return done.promise();
}

function clearOrderUpdatesCache() {
    try { window.sessionStorage.removeItem(ORDERS_CACHE_KEY); } catch (e) {}
}

// The top bar's "Order updates (N)" link, for logged-in customers with orders that moved on.
function renderOrderUpdatesLink() {
    var li = $('#order-updates');
    if (!li.length || !$.cookie('logged_in') || /customer-orders\.html$/.test(location.pathname)) {
        return; // the order history marks them seen itself
    }
    cachedOrderUpdates().done(function (orders) {
        var updates = orderUpdates(orders);
        if (updates.length) {
            li.empty().append($('<a href="customer-orders.html" class="order-updates"></a>').append('<i class="fa fa-truck"></i> ')
                .append(document.createTextNode('Order updates (' + updates.length + ')'))).show();
        }
    });
}

// ---- Returns and replacements -------------------------------------------------------------------------------

var RETURN_REASONS = [
    {code: "DAMAGED", label: "Damaged or faulty"},
    {code: "WRONG_ITEM", label: "Wrong item sent"},
    {code: "NOT_AS_DESCRIBED", label: "Not as described"},
    {code: "DOES_NOT_FIT", label: "Doesn't fit"},
    {code: "CHANGED_MIND", label: "Changed my mind"},
    {code: "OTHER", label: "Other (please tell us)"}
];

function returnReasonLabel(code) {
    var r = $.grep(RETURN_REASONS, function (x) { return x.code === code; })[0];
    return r ? r.label : code;
}

function returnStepsFor(type) {
    return [
        {status: "REQUESTED", label: "Requested", icon: "fa-undo", hint: ""},
        {status: "APPROVED", label: "Approved", icon: "fa-check", hint: "Being reviewed"},
        {status: "SENT_BACK", label: "Sent back", icon: "fa-paper-plane", hint: "Not sent yet", optional: true},
        {status: "RECEIVED", label: "Received", icon: "fa-inbox", hint: "Not received yet"},
        type === "REPLACEMENT"
            ? {status: "REPLACED", label: "Replacement sent", icon: "fa-truck", hint: "Not sent yet"}
            : {status: "REFUNDED", label: "Refunded", icon: "fa-money", hint: "Not refunded yet"}
    ];
}

// A return request's progress, drawn like the order tracker: steps reached (with their times), then Rejected or
// Cancelled in red if it was closed.
function renderReturnTracking(container, r) {
    var reached = {};
    $.each(r.events || [], function (i, e) { reached[e.status] = e.at || true; });
    var closed = r.status === "REJECTED" || r.status === "CANCELLED";
    var list = $('<ol class="order-tracking return-tracking"></ol>').attr('data-status', r.status);
    var beyond = closed || $.inArray(r.status, ["RECEIVED", "REFUNDED", "REPLACED"]) >= 0;
    $.each(returnStepsFor(r.type), function (i, step) {
        var at = reached[step.status];
        if (closed && !at) return;
        if (step.optional && !at && beyond) return; // the parcel arrived without the customer saying it was sent
        var state = step.status === r.status ? "current" : at ? "done" : "upcoming";
        list.append($('<li></li>').addClass(state).attr('data-step', step.status)
            .append($('<span class="step-icon"></span>').append($('<i class="fa"></i>').addClass(state === "done" ? "fa-check" : step.icon)))
            .append($('<span class="step-label"></span>').text(step.label))
            .append($('<span class="step-time"></span>').text(at && at !== true ? formatOrderTime(at) : step.hint)));
    });
    if (closed) {
        list.append($('<li class="cancelled current"></li>').attr('data-step', r.status)
            .append('<span class="step-icon"><i class="fa fa-times"></i></span>')
            .append($('<span class="step-label"></span>').text(r.status === "REJECTED" ? "Rejected" : "Cancelled"))
            .append($('<span class="step-time"></span>').text(reached[r.status] && reached[r.status] !== true ? formatOrderTime(reached[r.status]) : "")));
    }
    $(container).empty().append(list);
}

// The order history's label for an order's latest return request, if any.
function returnStatusLabel(order) {
    var labels = {REQUESTED: "Return requested", APPROVED: "Return approved", SENT_BACK: "Return sent", RECEIVED: "Return received",
        REFUNDED: "Refunded", REPLACED: "Replacement sent", REJECTED: "Return rejected", CANCELLED: "Return cancelled"};
    var text = order && labels[order.returnStatus];
    return text ? $('<span class="label label-warning return-label"></span>').text(text) : $();
}

// "Replacement for #..." badge on a free replacement order.
function replacementLabel(order) {
    return order && order.replacementFor
        ? $('<span class="label label-default replacement-label"></span>').append('<i class="fa fa-refresh"></i> ')
            .append(document.createTextNode('Replacement for #' + String(order.replacementFor).slice(-6)))
            .attr('title', 'Sent free of charge to replace items of order ' + order.replacementFor)
        : $();
}

function orderStatusLabel(order) {
    switch (trackingStatusOf(order)) {
        case "CANCELLED":
            return $('<span class="label label-default">Cancelled</span>');
        case "PENDING":
            return $('<span class="label label-warning">Pending</span>');
        case "SHIPPED":
            return $('<span class="label label-primary"><i class="fa fa-truck"></i> Shipped</span>');
        case "DELIVERED":
            return $('<span class="label label-info"><i class="fa fa-home"></i> Delivered</span>');
        default:
            return $('<span class="label label-success">Confirmed</span>');
    }
}

// Handed to the shipping service (after the cancellation window, or at placement for older orders).
function isSentForShipping(order) {
    return !!order && (!!order.shipmentRequestedAt || !!order.shipment);
}

function isCancellable(order) {
    return !!order && (order.status === "PLACED" || !order.status) && !!order.cancellableUntil
        && new Date(order.cancellableUntil).getTime() > Date.now() && !isSentForShipping(order);
}

function cancelOrder(id) {
    return $.ajax({url: "/orders/" + id + "/cancel", type: "POST", dataType: "json"});
}

// function update To Cart(itemId, quantity, callback)
// cart/update request sent to frontend server (index.js - app.post("/cart/update" function...)
function updateToCart(id, quantity, next) {

	console.log("Sending request to update cart: item: " + id + " quantity: " + quantity);
    $.ajax({
        url: "cart/update",
        type: "POST",
        data: JSON.stringify({"id": id, "quantity": quantity}),
        success: function (data, textStatus, jqXHR) {
            console.log('Item updated: ' + id + ', ' + textStatus);
            next();
        },
        error: function (jqXHR, textStatus, errorThrown) {
            console.error('Could not update item: ' + id + ', due to: ' + textStatus + ' | ' + errorThrown);
            if (jqXHR.status == 409 || jqXHR.status == 400) {
                // The basket page reloads after updating: show why this quantity was not changed.
                var message = "That quantity is not available.";
                try {
                    message = JSON.parse(jqXHR.responseText).message || message;
                } catch (e) {}
                setFlash(message + " Your basket was not changed for that item.", "danger");
            }
            next();
        }
    });
}

function username(id, callback) {
    console.log("Requesting user account information " + id);
    $.ajax({
        url: "customers/" + id,
        type: "GET",
        success: function (data, textStatus, jqXHR) {
            json = JSON.parse(data);
            if (json.status_code !== 500) {
                callback(json.firstName + " " + json.lastName);
            } else {
                console.error('Could not get user information: ' + id + ', due to: ' + json.status_text + ' | ' + json.error);
                return callback(undefined);
            }
        },
        error: function (jqXHR, textStatus, errorThrown) {
            console.error('Could not get user information: ' + id + ', due to: ' + textStatus + ' | ' + errorThrown);
        }
    });
}

function address() {
    var data = {
        "number": $("#form-number").val(),
        "street": $("#form-street").val(),
        "city": $("#form-city").val(),
        "postcode": $("#form-post-code").val(),
        "country": $("#form-country").val()
    };
    $.ajax({
        url: "addresses",
        type: "POST",
        async: false,
        data: JSON.stringify(data),
        success: function (data, textStatus, jqXHR) {
            location.reload();
        },
        error: function (jqXHR, textStatus, errorThrown) {
            $("#user-message").html('<div class="alert alert-danger alert-dismissible" role="alert"><button type="button" class="close" data-dismiss="alert" aria-label="Close"><span aria-hidden="true">&times;</span></button> Error saving the address. ' + errorThrown + '</div>');
            console.log('error: ' + JSON.stringify(jqXHR));
            console.log('error: ' + textStatus);
            console.log('error: ' + errorThrown);
        },
    });
    return false;
}

function card() {
    var data = {
        "longNum": $("#form-card-number").val(),
        "expires": $("#form-expires").val(),
        "ccv": $("#form-ccv").val()
    };
    $.ajax({
        url: "cards",
        type: "POST",
        async: false,
        data: JSON.stringify(data),
        success: function (data, textStatus, jqXHR) {
            location.reload();
        },
        error: function (jqXHR, textStatus, errorThrown) {
            $("#user-message").html('<div class="alert alert-danger alert-dismissible" role="alert"><button type="button" class="close" data-dismiss="alert" aria-label="Close"><span aria-hidden="true">&times;</span></button> Error saving the creditcard. ' + errorThrown + '</div>');
            console.log('error: ' + JSON.stringify(jqXHR));
            console.log('error: ' + textStatus);
            console.log('error: ' + errorThrown);
        },
    });
    return false;
}
