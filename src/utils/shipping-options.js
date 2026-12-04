const defaults = [
  { name: "Retiro en tienda", description: "Coordinamos el retiro por WhatsApp.", price: 0, active: true },
  { name: "Delivery Santo Domingo", description: "Entrega local dentro de Santo Domingo.", price: 0, active: true },
  { name: "Envío al interior", description: "Envío a otras provincias de República Dominicana.", price: 0, active: true }
];

module.exports = function activeShippingOptions(settings = {}) {
  const options = Array.isArray(settings?.shippingOptions) ? settings.shippingOptions : [];
  const active = options.filter(option => option && option.active !== false && option.name);
  return active.length ? active : defaults;
};
