function login() {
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

function order() {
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
                setFlash("Order placed." + (saved > 0 ? " You saved " + formatMoney(saved, placed.currency) + " with Premium." : ""));
                clearAppliedCoupon();
                deleteCart();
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

// Coupon applied on the basket page; kept for the browser session so it survives basket updates.
function getAppliedCoupon() {
    try {
        return window.sessionStorage.getItem("coupon") || "";
    } catch (e) {
        return "";
    }
}

function setAppliedCoupon(code) {
    try {
        window.sessionStorage.setItem("coupon", code);
    } catch (e) {}
}

function clearAppliedCoupon() {
    try {
        window.sessionStorage.removeItem("coupon");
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
    if (!order || !order.member || order.status === "CANCELLED") {
        return 0;
    }
    return Math.round(((order.memberDiscount || 0) + (order.shippingWaived || 0)) * 100) / 100;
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

function orderStatusLabel(order) {
    if (order && order.status === "CANCELLED") {
        return $('<span class="label label-default">Cancelled</span>');
    }
    if (order && order.status === "PAYMENT_UNCONFIRMED") {
        return $('<span class="label label-warning">Payment pending</span>');
    }
    if (isSentForShipping(order)) {
        return $('<span class="label label-primary">Sent for shipping</span>');
    }
    return $('<span class="label label-success">Placed</span>');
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
