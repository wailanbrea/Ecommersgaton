const test = require("node:test");
const assert = require("node:assert/strict");
const Product = require("../src/models/Product");
const SiteSettings = require("../src/models/SiteSettings");
const router = require("../src/routes/store");

test("cambio de precio vuelve al carrito con aviso antes y durante checkout", async () => {
  const oldFind = Product.find;
  const oldSettings = SiteSettings.findOne;
  Product.find = () => ({ lean: async () => [{ _id: "fixture", active: true, stock: 5, basePrice: 200, hasCustomization: false }] });
  SiteSettings.findOne = () => ({ lean: async () => ({}) });
  const route = (method, path) => router.stack.find(layer => layer.route?.path === path && layer.route.methods[method]).route.stack.at(-1).handle;
  const makeReq = () => ({
    session: { cart: [{ productId: "fixture", quantity: 1, unitPrice: 100, lineTotal: 100 }], checkoutToken: "a".repeat(64) },
    query: {}, body: { checkoutToken: "a".repeat(64) }
  });
  try {
    for (const method of ["get", "post"]) {
      const req = makeReq();
      let destination;
      await route(method, "/checkout")(req, { redirect: value => { destination = value; } });
      assert.equal(destination, "/cart?prices=updated");
      assert.equal(req.session.cart[0].unitPrice, 200);
      let rendered;
      req.query = { prices: "updated" };
      await route("get", "/cart")(req, { render: (view, data) => { rendered = { view, ...data }; } });
      assert.equal(rendered.view, "store/cart");
      assert.equal(rendered.pricesUpdated, true);
      assert.equal(rendered.subtotal, 200);
    }
  } finally {
    Product.find = oldFind;
    SiteSettings.findOne = oldSettings;
  }
});

test("checkout acepta solo el método activo elegido en el carrito", async () => {
  const oldFind = Product.find, oldSettings = SiteSettings.findOne;
  Product.find = () => ({ lean: async () => [{ _id: "fixture", active: true, stock: 5, basePrice: 200, hasCustomization: false }] });
  SiteSettings.findOne = () => ({ lean: async () => ({ shippingOptions: [
    { name: "Interior", price: 250, active: true },
    { name: "Desactivado", price: 5, active: false }
  ] }) });
  const handler = router.stack.find(layer => layer.route?.path === "/checkout" && layer.route.methods.get).route.stack.at(-1).handle;
  try {
    for (const [method, expected] of [["Interior", "Interior"], ["Desactivado", ""], ["Inventado", ""]]) {
      const req = { session: { cart: [{ productId: "fixture", quantity: 1, unitPrice: 200, lineTotal: 200 }] }, query: { shippingMethod: method } };
      let result;
      await handler(req, { render: (view, data) => { result = data; }, redirect: dest => { throw new Error(dest); } });
      assert.equal(result.selectedShipping, expected);
      assert.equal(result.shippingOptions[0].price, 250);
    }
  } finally {
    Product.find = oldFind;
    SiteSettings.findOne = oldSettings;
  }
});
