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
        data: JSON.stringify(coupon ? {"coupon": coupon} : {}),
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
                    $("#user-message .msg").text(" You saved " + formatMoney(saved) + " with Premium.");
                }
                // The basket form then goes to the order history: carry the confirmation over to that page.
                setFlash("Order placed." + (saved > 0 ? " You saved " + formatMoney(saved) + " with Premium." : ""));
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
            if (jqXHR.status == 406) {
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
    var what = order.couponType === "PERCENTAGE" ? (+value.toFixed(2)) + "% off" : "$" + value.toFixed(2) + " off";
    return order.couponCode + " (" + what + ")";
}

function formatMoney(amount) {
    return "$" + (Number(amount) || 0).toFixed(2);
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
function setFlash(text) {
    try {
        window.sessionStorage.setItem("flash", text);
    } catch (e) {}
}

function showFlash(target) {
    var text = null;
    try {
        text = window.sessionStorage.getItem("flash");
        window.sessionStorage.removeItem("flash");
    } catch (e) {}
    if (text) {
        $(target).empty().append($('<div class="alert alert-success alert-dismissible" role="alert"></div>')
            .append('<button type="button" class="close" data-dismiss="alert" aria-label="Close"><span aria-hidden="true">&times;</span></button> ')
            .append(document.createTextNode(text)));
    }
}

function describeMembershipEnd(m) {
    if (!m || !m.expiresAt) {
        return "";
    }
    var date = new Date(m.expiresAt).toLocaleDateString();
    return m.autoRenew ? "Renews on " + date + " for " + formatMoney(m.fee) + "." : "Ends on " + date + ".";
}

// Savings recorded on a placed order: member discount plus the shipping that was not charged.
function memberSavingsOf(order) {
    if (!order || !order.member) {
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

// Product prices: add the member price under every element with class "price" and a data-price attribute.
function showMemberPrices(root) {
    getMembership().done(function (m) {
        $(root || document).find('.price[data-price]').not('.member-priced').each(function () {
            var el = $(this).addClass('member-priced');
            var price = Number(el.attr('data-price'));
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
                link.append($('<span></span>').text(' saved ' + formatMoney(m.savings)));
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
        }
    });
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
