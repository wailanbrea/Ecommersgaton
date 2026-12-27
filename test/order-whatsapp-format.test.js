const test = require("node:test");
const assert = require("node:assert/strict");
const { formatOrderSequenceNumber, buildOrderWhatsAppMessage } = require("../src/utils/orderFormatting");

function fmt(val) {
  return `RD$ ${Number(val || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

test("formatOrderSequenceNumber genera numeración con al menos 5 dígitos desde 00001", () => {
  assert.equal(formatOrderSequenceNumber(1), "00001");
  assert.equal(formatOrderSequenceNumber(25), "00025");
  assert.equal(formatOrderSequenceNumber(99999), "99999");
  assert.equal(formatOrderSequenceNumber(100000), "100000");
});

test("buildOrderWhatsAppMessage genera mensaje claro, ordenado y entendible con numeración 00001", () => {
  const msg = buildOrderWhatsAppMessage({
    _id: "f82edda548d3fe716782814d",
    orderNumber: "00001",
    customerName: "Sandy M",
    phone: "8493306269",
    shippingMethod: "Envios - Santo Domingo",
    shippingDescription: "Precio a coordinar con la tienda",
    items: [
      {
        productName: "Collar Mi Tesoro",
        quantity: 1,
        variantLabel: "Gato · Dorado · Acero Inoxidable",
        customizationSummary: "Frente: Sandy | Tipografía: Courier Prime",
        lineTotal: 990
      }
    ],
    subtotal: 990,
    shippingCost: 0,
    total: 990
  }, fmt);

  assert.match(msg, /^Hola, quiero confirmar mi pedido realizado en GATON DO\.\n\n/);
  assert.match(msg, /\*Pedido:\* 00001/);
  assert.match(msg, /\*Cliente:\* Sandy M/);
  assert.match(msg, /\*Teléfono:\* 8493306269/);
  assert.match(msg, /\*Forma de envío:\* Envios - Santo Domingo/);
  assert.match(msg, /\*Detalle envío:\* Precio a coordinar con la tienda/);
  assert.match(msg, /\*Productos:\*\n• 1 x Collar Mi Tesoro \(Gato · Dorado · Acero Inoxidable\)\n  Personalización: Frente: Sandy \| Tipografía: Courier Prime\n  Precio: RD\$ 990\.00/);
  assert.match(msg, /\n\nSubtotal: RD\$ 990\.00\nEnvío: RD\$ 0\.00\n\n\*Total: RD\$ 990\.00\*/);
});

test("buildOrderWhatsAppMessage incluye desglose de descuento por cantidad cuando aplica", () => {
  const msg = buildOrderWhatsAppMessage({
    orderNumber: "00002",
    customerName: "Carlos R",
    phone: "8095551234",
    shippingMethod: "Retiro en tienda",
    items: [
      { productName: "Anillos Vínculo", quantity: 1, variantLabel: "Dorado", lineTotal: 990 },
      { productName: "Anillos Vínculo", quantity: 1, variantLabel: "Plateado", lineTotal: 990 }
    ],
    grossSubtotal: 1980,
    discountTotal: 190,
    subtotal: 1790,
    shippingCost: 0,
    total: 1790
  }, fmt);

  assert.match(msg, /Subtotal piezas: RD\$ 1,980\.00/);
  assert.match(msg, /Descuento por cantidad: -RD\$ 190\.00/);
  assert.match(msg, /Subtotal: RD\$ 1,790\.00/);
  assert.match(msg, /\*Total: RD\$ 1,790\.00\*/);
});
