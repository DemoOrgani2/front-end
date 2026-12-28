(function () {
  'use strict';

  // What the shop's pages may see of an order. The orders service's document also carries the payment card (full
  // number and security code), the customer's account details and internal fields; none of them are sent to the
  // browser. Add a field here only if a page needs it.
  var FIELDS = ["id", "customerId", "date", "status", "total", "subtotal", "shipping", "discount", "couponCode", "couponType",
    "couponValue", "member", "memberDiscount", "shippingWaived", "cancellableUntil", "cancelledAt", "refundDue",
    "refundedAt", "refundState", "shipAfter", "shipmentRequestedAt", "currency", "exchangeRate",
    "pointsRedeemed", "pointsDiscount", "pointsEarned", "pointsToEarn", "buyNow", "confirmedAt", "deliveredAt",
    "trackingStatus", "returnStatus", "returnsUpdatedAt", "replacementFor", "returnRefunded", "fullyReturned",
    "returnedMemberDiscount"];
  var TRACKING = ["PENDING", "CONFIRMED", "SHIPPED", "DELIVERED", "CANCELLED"];

  module.exports = function customerOrderView(order) {
    if (!order || typeof order !== "object") {
      return order;
    }
    var view = {};
    FIELDS.forEach(function (f) {
      if (order[f] !== undefined) {
        view[f] = order[f];
      }
    });
    if (order.customer) {
      view.customer = {firstName: order.customer.firstName, lastName: order.customer.lastName};
    }
    if (order.address) {
      var a = order.address;
      view.address = {number: a.number, street: a.street, city: a.city, postcode: a.postcode, country: a.country};
    }
    if (Array.isArray(order.items)) {
      view.items = order.items.map(function (i) {
        return {itemId: i.itemId, quantity: i.quantity, unitPrice: i.unitPrice};
      });
    }
    view.shipment = order.shipment ? {id: order.shipment.id} : null;
    // Order progress: the steps reached and when (only known steps, and only their status and time).
    if (Array.isArray(order.tracking)) {
      view.tracking = order.tracking.filter(function (e) {
        return e && TRACKING.indexOf(e.status) >= 0;
      }).map(function (e) {
        return {status: e.status, at: typeof e.at === "string" ? e.at : null};
      });
    }
    // The pages read the order id from its self link.
    if (order._links && order._links.self && typeof order._links.self.href === "string") {
      view._links = {self: {href: order._links.self.href}};
    }
    return view;
  };
}());
