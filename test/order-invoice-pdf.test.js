const test = require("node:test");
const assert = require("node:assert/strict");
const { PDFParse } = require("pdf-parse");
const {
  buildOrderInvoicePdfBuffer,
  formatInvoiceNumber,
  extractCustomerLocation,
  buildItemSpecifications
} = require("../src/services/orderInvoicePdf");

test("formatInvoiceNumber rellena numeros a 6 digitos y soporta fallback", () => {
  assert.equal(formatInvoiceNumber({ orderNumber: 1 }), "000001");
  assert.equal(formatInvoiceNumber({ orderNumber: "42" }), "000042");
  assert.equal(formatInvoiceNumber({ _id: "67a9bc12def345" }), "DEF345");
});

test("extractCustomerLocation extrae ciudad desde shippingMethod y direccion desde notes", () => {
  const loc = extractCustomerLocation({
    shippingMethod: "Envíos - Santo Domingo",
    notes: "Av. Winston Churchill #45, Piantini"
  });
  assert.equal(loc.city, "Santo Domingo");
  assert.equal(loc.address, "Av. Winston Churchill #45, Piantini");
});

test("buildItemSpecifications combina variante y personalizacion", () => {
  const specs = buildItemSpecifications({
    variantOptionValue: "Dorado · Acero Inoxidable · 45cm",
    engravingFields: [
      { label: "Frente", value: "Sandy" },
      { label: "Reverso", value: "27/12/2026" }
    ]
  });
  assert.equal(specs, "Dorado · Acero Inoxidable · 45cm | Frente: Sandy · Reverso: 27/12/2026");
});

test("buildOrderInvoicePdfBuffer genera PDF valido con estructura oficial GATON DO", async () => {
  const order = {
    _id: "ord_test_001",
    orderNumber: 1,
    customerName: "Sandy M.",
    phone: "8493306269",
    shippingMethod: "Envíos - Santo Domingo",
    notes: "Av. Independencia Km 11, Distrito Nacional",
    createdAt: "2026-12-30T14:30:00.000Z",
    grossSubtotal: 1980,
    discountTotal: 198,
    subtotal: 1782,
    shippingCost: 250,
    total: 2032,
    items: [
      {
        productName: "Collar Mi Tesoro",
        quantity: 2,
        unitPrice: 990,
        lineTotal: 1980,
        variantOptionValue: "Acero Inoxidable · Dorado · 45 cm",
        customizationSummary: "Frente: Sandy | Tipografía: Courier Prime"
      }
    ]
  };

  const buffer = await buildOrderInvoicePdfBuffer(order, {
    siteSettings: { phone: "18493306269", siteUrl: "https://gaton.bsolutions.dev" },
    paymentMethod: "Transferencia Bancaria"
  });

  assert.ok(Buffer.isBuffer(buffer));
  assert.equal(buffer.subarray(0, 5).toString("ascii"), "%PDF-");

  const parser = new PDFParse({ data: buffer });
  const parsed = await parser.getText();
  const text = parsed.text || "";
  const compact = text.replace(/\s+/g, "");

  assert.equal(parsed.total, 1);

  for (const expected of [
    "Contacto: +1 (849) 330-6269",
    "FACTURA",
    "000001",
    "30/12/2026",
    "Sandy M.",
    "8493306269",
    "Santo Domingo",
    "CANT.",
    "PRODUCTO",
    "ESPECIFICACIONES",
    "PRECIO UNIT.",
    "IMPORTE",
    "Collar Mi Tesoro",
    "Transferencia Bancaria",
    "SUBTOTAL",
    "DESCUENTO",
    "ENVÍO",
    "TOTAL",
    "GARANTÍA DE 60 DÍAS",
    "gaton.bsolutions.dev"
  ]) {
    assert.ok(text.includes(expected), `Falta texto esperado en PDF: ${expected}`);
  }

  for (const spaced of [
    "GATONDO",
    "N.ºDEFACTURA",
    "DATOSDELCLIENTE",
    "PAGOYENVÍO",
    "JOYERÍA·PERSONALIZACIÓN·FRAGANCIAS"
  ]) {
    assert.ok(compact.includes(spaced), `Falta encabezado esperado en PDF: ${spaced}`);
  }
});
