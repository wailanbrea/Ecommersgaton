function formatOrderSequenceNumber(seqNumber) {
  const num = Math.max(1, Math.trunc(Number(seqNumber || 1)));
  return String(num).padStart(5, "0");
}

function defaultCurrency(value = 0) {
  const number = Number(value || 0);
  return `RD$ ${number.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function buildOrderWhatsAppMessage(order = {}, formatCurrency = defaultCurrency) {
  const fmt = typeof formatCurrency === "function" ? formatCurrency : defaultCurrency;
  const orderNumber = order.orderNumber || order._id || "";

  const headerLines = [
    "Hola, quiero confirmar mi pedido realizado en GATON DO.",
    "",
    `*Pedido:* ${orderNumber}`,
    `*Cliente:* ${order.customerName || ""}`,
    `*Teléfono:* ${order.phone || ""}`,
    order.shippingMethod ? `*Forma de envío:* ${order.shippingMethod}` : "",
    order.shippingDescription ? `*Detalle envío:* ${order.shippingDescription}` : ""
  ].filter((line, idx) => idx === 1 || Boolean(line));

  const productBlocks = (order.items || []).map((item) => {
    const qty = Number(item.quantity || 1);
    const variant = item.variantLabel || item.variantOptionValue || "";
    const lines = [
      `• ${qty} x ${item.productName || "Producto"}${variant ? ` (${variant})` : ""}`
    ];
    if (item.customizationSummary) {
      lines.push(`  Personalización: ${item.customizationSummary}`);
    }
    const photoCount = Array.isArray(item.customizationPhotoUrls) && item.customizationPhotoUrls.length
      ? item.customizationPhotoUrls.length
      : (item.customizationPhotoUrl ? 1 : 0);
    if (photoCount > 0) {
      lines.push(`  Fotos para fotograbado: ${photoCount === 1 ? "1 foto cargada" : `${photoCount} fotos cargadas`} (revisar en el panel del pedido)`);
    }
    lines.push(`  Precio: ${fmt(item.lineTotal || 0)}`);
    return lines.join("\n");
  });

  const sections = [headerLines.join("\n")];

  if (productBlocks.length) {
    sections.push(`*Productos:*\n${productBlocks.join("\n\n")}`);
  }

  if (order.notes) {
    sections.push(`*Notas:* ${order.notes}`);
  }

  const totalLines = [];
  if (Number(order.discountTotal || 0) > 0) {
    const gross = order.grossSubtotal || (Number(order.subtotal || 0) + Number(order.discountTotal || 0));
    totalLines.push(`Subtotal piezas: ${fmt(gross)}`);
    totalLines.push(`Descuento por cantidad: -${fmt(order.discountTotal || 0)}`);
  }
  totalLines.push(`Subtotal: ${fmt(order.subtotal || 0)}`);
  totalLines.push(`Envío: ${fmt(order.shippingCost || 0)}`);
  totalLines.push("");
  totalLines.push(`*Total: ${fmt(order.total || 0)}*`);

  sections.push(totalLines.join("\n"));

  return sections.join("\n\n");
}

module.exports = {
  formatOrderSequenceNumber,
  buildOrderWhatsAppMessage
};
