const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ejs = require("ejs");
const options = require("../src/utils/shipping-options");

test("el carrito presenta entregas activas y costo a coordinar sin inventar importes", () => {
  const active = options({ shippingOptions: [
    { name: "Interior", price: 250, description: "Envío nacional", active: true },
    { name: "Retiro", price: 0, active: true },
    { name: "Oculto", price: 500, active: false }
  ] });
  const html = ejs.render(fs.readFileSync("views/partials/basket-panel.ejs", "utf8"), {
    basketLines: [{ productName: "Pieza", cartKey: "uno", quantity: 1, unitPrice: 800 }],
    basketShippingOptions: active,
    formatCurrency: n => `RD$ ${Number(n).toFixed(2)}`
  });
  assert.match(html, /Interior/);
  assert.match(html, /RD\$ 250\.00/);
  assert.match(html, /A coordinar/);
  assert.match(html, /RD\$ 1050\.00/);
  assert.doesNotMatch(html, /Oculto/);
  assert.match(html, /action="\/checkout" method="get"/);
});
