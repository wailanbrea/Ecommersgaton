const fs = require("fs");
const path = require("path");
const PDFDocument = require("pdfkit");
const safePublicUrl = require("../utils/safePublicUrl");

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN_X = 42;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2; // 528 pt

const COLORS = {
  tealDark: "#00323d",
  tealAccent: "#016b83",
  tealDivider: "#2b5b66",
  gold: "#c9a961",
  sage: "#8fa977",
  sageLight: "#eaf0e4",
  sageRule: "#c8d6be",
  borderLight: "#d9e2e0",
  headerMuted: "#d3e2e2",
  headerLabel: "#cfe0e0",
  headerRule: "#8fb2b9",
  subtext: "#5c747a",
  ink: "#1f2937",
  white: "#ffffff"
};

const DEFAULT_INVOICE_CONFIG = Object.freeze({
  brandTitle: "GATON DO",
  contactPhone: "+1 (849) 330-6269",
  defaultPaymentMethod: "A coordinar",
  warrantyTitle: "GARANTÍA DE 60 DÍAS",
  warrantyText: "En joyería, desde la fecha de emisión de esta factura. Conserva este documento.",
  warrantyLinkLabel: "Consulta las condiciones de garantía",
  warrantyLinkUrl: "https://gaton.bsolutions.dev/garantia-y-politicas",
  footerTagline: "JOYERÍA · PERSONALIZACIÓN · FRAGANCIAS",
  footerWebsite: "gaton.bsolutions.dev"
});

const LOGO_CANDIDATES = [
  path.join(__dirname, "../../public/images/logo-gatondo-wordmark-white.png"),
  path.join(__dirname, "../../public/images/logo-gatondo-white.png"),
  path.join(__dirname, "../../public/images/logo-gatondo-white-horizontal.png")
];

function resolveLogoPath() {
  for (const candidate of LOGO_CANDIDATES) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function formatPaymentMethodLabel(raw, fallback = DEFAULT_INVOICE_CONFIG.defaultPaymentMethod) {
  const clean = String(raw || "").trim();
  if (!clean) return fallback;
  const key = clean.toLowerCase().replace(/[\s-]+/g, "_");
  const map = {
    cash_on_delivery: "Pago contra entrega",
    cod: "Pago contra entrega",
    contra_entrega: "Pago contra entrega",
    bank_transfer: "Transferencia bancaria",
    transfer: "Transferencia bancaria",
    transferencia: "Transferencia bancaria",
    cash: "Efectivo",
    efectivo: "Efectivo",
    card: "Tarjeta de crédito / débito",
    credit_card: "Tarjeta de crédito / débito",
    debit_card: "Tarjeta de crédito / débito",
    tarjeta: "Tarjeta de crédito / débito",
    whatsapp: "A coordinar",
    pending: "A coordinar",
    to_coordinate: "A coordinar",
    a_coordinar: "A coordinar"
  };
  return map[key] || clean;
}

function formatContactPhone(raw) {
  const clean = String(raw || "").trim();
  if (!clean) return DEFAULT_INVOICE_CONFIG.contactPhone;
  const digits = clean.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) {
    return `+1 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  if (digits.length === 10) {
    return `+1 (${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  return clean;
}

function normalizeInvoiceConfig(siteSettings = {}) {
  const raw = siteSettings && typeof siteSettings === "object" && siteSettings.invoiceConfig && typeof siteSettings.invoiceConfig === "object"
    ? siteSettings.invoiceConfig
    : {};

  const fallbackPhone = formatContactPhone(siteSettings?.phone || siteSettings?.whatsapp);
  const contactPhone = String(raw.contactPhone || "").trim() || fallbackPhone;

  const rawWarrantyUrl = String(raw.warrantyLinkUrl || "").trim();
  const safeWarrantyUrl = safePublicUrl(rawWarrantyUrl, {
    allowRelative: false,
    fallback: DEFAULT_INVOICE_CONFIG.warrantyLinkUrl
  });

  const cleanHost = String(raw.footerWebsite || "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "");

  return {
    brandTitle: String(raw.brandTitle || "").trim() || DEFAULT_INVOICE_CONFIG.brandTitle,
    contactPhone,
    defaultPaymentMethod: String(raw.defaultPaymentMethod || "").trim() || DEFAULT_INVOICE_CONFIG.defaultPaymentMethod,
    warrantyTitle: String(raw.warrantyTitle || "").trim() || DEFAULT_INVOICE_CONFIG.warrantyTitle,
    warrantyText: String(raw.warrantyText || "").trim() || DEFAULT_INVOICE_CONFIG.warrantyText,
    warrantyLinkLabel: String(raw.warrantyLinkLabel || "").trim() || DEFAULT_INVOICE_CONFIG.warrantyLinkLabel,
    warrantyLinkUrl: safeWarrantyUrl || DEFAULT_INVOICE_CONFIG.warrantyLinkUrl,
    footerTagline: String(raw.footerTagline || "").trim() || DEFAULT_INVOICE_CONFIG.footerTagline,
    footerWebsite: cleanHost || DEFAULT_INVOICE_CONFIG.footerWebsite
  };
}

function formatInvoiceNumber(order) {
  const raw = String(order?.orderNumber ?? "").trim();
  if (/^\d+$/.test(raw)) {
    return raw.padStart(6, "0");
  }
  const digits = raw.replace(/\D/g, "");
  if (digits) {
    return digits.padStart(6, "0");
  }
  const idFallback = String(order?._id || "1").replace(/[^a-zA-Z0-9]/g, "");
  return (idFallback.slice(-6) || "000001").toUpperCase();
}

function formatInvoiceDate(dateValue) {
  if (typeof dateValue === "string") {
    const trimmed = dateValue.trim();
    const isoDay = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (isoDay) {
      return `${isoDay[3]}/${isoDay[2]}/${isoDay[1]}`;
    }
  }
  const d = dateValue ? new Date(dateValue) : new Date();
  if (Number.isNaN(d.getTime())) {
    return "";
  }
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Santo_Domingo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  }).formatToParts(d);
  const day = parts.find((p) => p.type === "day")?.value || "";
  const month = parts.find((p) => p.type === "month")?.value || "";
  const year = parts.find((p) => p.type === "year")?.value || "";
  return day && month && year ? `${day}/${month}/${year}` : "";
}

function formatMoneyAmount(amount) {
  const n = Number(amount || 0);
  const safe = Number.isFinite(n) ? n : 0;
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(safe);
}

function extractCustomerLocation(order) {
  const explicitAddress = String(order?.customerAddress || "").trim();
  const explicitCity = String(order?.customerCity || "").trim();
  const notes = String(order?.notes || "").trim();
  const shipping = String(order?.shippingMethod || "").trim();

  let city = explicitCity;
  if (!city) {
    const dashIdx = shipping.indexOf("-");
    if (dashIdx !== -1) {
      const candidate = shipping.slice(dashIdx + 1).trim();
      if (candidate && !/coordinar|pendiente|tienda/i.test(candidate)) {
        city = candidate;
      }
    }
  }

  let address = explicitAddress;
  if (!address && notes) {
    address = notes.split(/\r?\n/)[0].trim();
  }

  return { address, city };
}

function formatSpecLabel(rawLabel) {
  const clean = String(rawLabel || "").trim();
  if (!clean) return "";
  const lower = clean.toLowerCase();
  if (lower === "frente" || lower === "frontal") return "Grabado frontal";
  if (lower === "reverso" || lower === "atras" || lower === "atrás" || lower === "posterior") return "Grabado reverso";
  return clean;
}

function normalizeSpecSegments(rawSpecs) {
  return String(rawSpecs || "")
    .split(/\s*(?:\||·)\s*/)
    .map((seg) => seg.trim())
    .filter(Boolean)
    .map((seg) => {
      const colonIdx = seg.indexOf(":");
      if (colonIdx > 0) {
        const label = formatSpecLabel(seg.slice(0, colonIdx));
        const val = seg.slice(colonIdx + 1).trim();
        return val ? `${label}: ${val}` : label;
      }
      return seg;
    });
}

function formatItemProductTitle(item) {
  const name = String(item?.productName || "Producto").trim();
  const variant = String(item?.variantLabel || item?.variantOptionValue || "").trim();
  if (!variant) return name;
  const shortVariant = variant.split(/\s*[·|]\s*/)[0].trim();
  if (
    shortVariant &&
    !name.toLowerCase().includes(shortVariant.toLowerCase()) &&
    !String(item?.invoiceSpecs || "").toLowerCase().includes(shortVariant.toLowerCase())
  ) {
    return `${name} (${shortVariant})`;
  }
  return name;
}

function buildItemSpecifications(item) {
  const explicitSpecs = String(item?.invoiceSpecs || "").trim();
  if (explicitSpecs) {
    return normalizeSpecSegments(explicitSpecs).join(" · ");
  }
  const segments = [];
  const variant = String(item?.variantOptionValue || item?.variantLabel || "").trim();
  if (variant) {
    segments.push(...normalizeSpecSegments(variant));
  }
  const custom = String(item?.customizationSummary || "").trim();
  if (custom) {
    segments.push(...normalizeSpecSegments(custom));
  } else if (Array.isArray(item?.engravingFields) && item.engravingFields.length > 0) {
    for (const f of item.engravingFields) {
      const val = String(f?.value || "").trim();
      if (!val) continue;
      const label = formatSpecLabel(f?.label || f?.key || "");
      segments.push(label ? `${label}: ${val}` : val);
    }
  }
  return segments.join(" · ");
}

function drawFormattedSpecs(doc, specsText, x, y, width) {
  const segments = normalizeSpecSegments(specsText);
  if (!segments.length) return;

  const tokens = [];
  segments.forEach((seg, idx) => {
    const colonIdx = seg.indexOf(":");
    if (colonIdx > 0) {
      tokens.push({ text: seg.slice(0, colonIdx + 1), bold: true });
      tokens.push({ text: seg.slice(colonIdx + 1), bold: false });
    } else {
      tokens.push({ text: seg, bold: false });
    }
    if (idx < segments.length - 1) {
      tokens.push({ text: " · ", bold: false });
    }
  });

  tokens.forEach((tok, idx) => {
    const isFirst = idx === 0;
    const isLast = idx === tokens.length - 1;
    doc
      .font(tok.bold ? "Helvetica-Bold" : "Helvetica")
      .fontSize(8.2)
      .fillColor(COLORS.ink);
    if (isFirst) {
      doc.text(tok.text, x, y, { width, align: "left", continued: !isLast });
    } else {
      doc.text(tok.text, { width, align: "left", continued: !isLast });
    }
  });
}

function buildSampleInvoiceOrder() {
  return {
    _id: "muestra_000001",
    orderNumber: 1,
    customerName: "Sandy M.",
    phone: "8493306269",
    customerAddress: "Av. Independencia Km 11, Distrito Nacional",
    customerCity: "Santo Domingo",
    shippingMethod: "Envíos - Santo Domingo",
    paymentMethod: "Pago contra entrega",
    createdAt: new Date().toISOString(),
    grossSubtotal: 990,
    discountTotal: 0,
    subtotal: 990,
    shippingCost: 0,
    total: 990,
    items: [
      {
        productName: "Collar Mi Tesoro",
        variantLabel: "Gato",
        quantity: 1,
        unitPrice: 990,
        lineTotal: 990,
        customizationSummary: "Frente: Sandy | Tipografía: Courier Prime"
      }
    ]
  };
}

function drawTableHeader(doc, y) {
  doc.rect(MARGIN_X, y, CONTENT_WIDTH, 2.5).fill(COLORS.sage);
  doc.rect(MARGIN_X, y + 2.5, CONTENT_WIDTH, 31.5).fill(COLORS.sageLight);

  doc
    .font("Helvetica-Bold")
    .fontSize(8)
    .fillColor(COLORS.tealDark);

  doc.text("CANT.", MARGIN_X + 4, y + 13, { width: 34, align: "center", lineBreak: false });
  doc.text("PRODUCTO", MARGIN_X + 42, y + 13, { width: 136, align: "left", lineBreak: false });
  doc.text("ESPECIFICACIONES", MARGIN_X + 182, y + 13, { width: 212, align: "left", lineBreak: false });
  doc.text("PRECIO UNIT.", MARGIN_X + 398, y + 7, { width: 62, align: "right", lineBreak: false });
  doc.text("IMPORTE", MARGIN_X + 464, y + 7, { width: 60, align: "right", lineBreak: false });

  doc
    .font("Helvetica")
    .fontSize(7)
    .fillColor(COLORS.subtext);

  doc.text("RD$", MARGIN_X + 398, y + 19, { width: 62, align: "right", lineBreak: false });
  doc.text("RD$", MARGIN_X + 464, y + 19, { width: 60, align: "right", lineBreak: false });

  doc
    .moveTo(MARGIN_X, y + 34)
    .lineTo(MARGIN_X + CONTENT_WIDTH, y + 34)
    .lineWidth(1)
    .strokeColor(COLORS.tealDark)
    .stroke();

  return y + 34;
}

function drawFooterAndWarranty(doc, invoiceCfg) {
  const warrantyY = 664;
  doc
    .font("Helvetica-Bold")
    .fontSize(9)
    .fillColor(COLORS.tealDark)
    .text(invoiceCfg.warrantyTitle, MARGIN_X, warrantyY, {
      width: CONTENT_WIDTH,
      characterSpacing: 0.8,
      lineBreak: false
    });

  doc
    .font("Helvetica")
    .fontSize(8.5)
    .fillColor(COLORS.ink)
    .text(invoiceCfg.warrantyText, MARGIN_X, warrantyY + 15, {
      width: CONTENT_WIDTH,
      ellipsis: true,
      lineBreak: false
    });

  doc
    .font("Helvetica")
    .fontSize(8.5)
    .fillColor(COLORS.tealAccent)
    .text(invoiceCfg.warrantyLinkLabel, MARGIN_X, warrantyY + 29, {
      width: 300,
      underline: true,
      link: invoiceCfg.warrantyLinkUrl
    });

  const footerRuleY = 738;
  doc
    .moveTo(MARGIN_X, footerRuleY)
    .lineTo(MARGIN_X + CONTENT_WIDTH, footerRuleY)
    .lineWidth(1)
    .strokeColor(COLORS.gold)
    .stroke();

  doc
    .font("Helvetica-Bold")
    .fontSize(8)
    .fillColor(COLORS.tealDark)
    .text(invoiceCfg.footerTagline, MARGIN_X, footerRuleY + 11, {
      width: 340,
      characterSpacing: 0.9,
      lineBreak: false
    });

  const footerHref = safePublicUrl(`https://${invoiceCfg.footerWebsite}`, {
    allowRelative: false,
    fallback: "https://gaton.bsolutions.dev"
  });
  doc
    .font("Helvetica-Bold")
    .fontSize(8.5)
    .fillColor(COLORS.tealAccent)
    .text(invoiceCfg.footerWebsite, MARGIN_X + 340, footerRuleY + 10.5, {
      width: CONTENT_WIDTH - 340,
      align: "right",
      link: footerHref
    });
}

function buildOrderInvoicePdfBuffer(order, { siteSettings = {}, paymentMethod = "" } = {}) {
  return new Promise((resolve, reject) => {
    try {
      const invoiceCfg = normalizeInvoiceConfig(siteSettings);
      const doc = new PDFDocument({
        size: "LETTER",
        margin: 0,
        autoFirstPage: true,
        info: {
          Title: `Factura ${formatInvoiceNumber(order)} - ${invoiceCfg.brandTitle}`,
          Author: invoiceCfg.brandTitle
        }
      });

      const chunks = [];
      doc.on("data", (chunk) => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      // 1. Header full-bleed (compacto)
      doc.rect(0, 0, PAGE_WIDTH, 146).fill(COLORS.tealDark);
      doc.rect(0, 146, PAGE_WIDTH, 3).fill(COLORS.gold);

      const logoPath = resolveLogoPath();
      if (logoPath) {
        doc.image(logoPath, MARGIN_X, 20, { fit: [155, 48], align: "left", valign: "center" });
      }

      doc
        .font("Helvetica-Bold")
        .fontSize(14)
        .fillColor(COLORS.white)
        .text(invoiceCfg.brandTitle, MARGIN_X, 84, {
          width: 215,
          characterSpacing: 2.5,
          lineBreak: false
        });

      doc
        .font("Helvetica")
        .fontSize(9.5)
        .fillColor(COLORS.headerMuted)
        .text(`Contacto: ${invoiceCfg.contactPhone}`, MARGIN_X, 108, {
          width: 220,
          lineBreak: false
        });

      // Vertical divider
      doc
        .moveTo(267, 18)
        .lineTo(267, 126)
        .lineWidth(0.75)
        .strokeColor(COLORS.tealDivider)
        .stroke();

      // Right header: FACTURA
      doc
        .font("Times-Roman")
        .fontSize(38)
        .fillColor(COLORS.white)
        .text("FACTURA", 290, 18, {
          width: 280,
          characterSpacing: 2,
          lineBreak: false
        });

      doc
        .moveTo(290, 68)
        .lineTo(570, 68)
        .lineWidth(1)
        .strokeColor(COLORS.gold)
        .stroke();

      doc
        .font("Helvetica-Bold")
        .fontSize(8)
        .fillColor(COLORS.headerLabel)
        .text("N.º DE FACTURA", 290, 84, { width: 150, characterSpacing: 1, lineBreak: false });

      doc
        .font("Helvetica-Bold")
        .fontSize(17)
        .fillColor(COLORS.white)
        .text(formatInvoiceNumber(order), 290, 99, { width: 160, lineBreak: false });

      doc
        .font("Helvetica-Bold")
        .fontSize(8)
        .fillColor(COLORS.headerLabel)
        .text("FECHA:", 462, 84, { width: 108, characterSpacing: 1, lineBreak: false });

      doc
        .font("Helvetica")
        .fontSize(11)
        .fillColor(COLORS.white)
        .text(formatInvoiceDate(order?.invoiceDate || order?.createdAt), 462, 103, { width: 108, lineBreak: false });

      doc
        .moveTo(462, 121)
        .lineTo(570, 121)
        .lineWidth(0.6)
        .strokeColor(COLORS.headerRule)
        .stroke();

      // 2. DATOS DEL CLIENTE (inline compacto)
      doc.rect(MARGIN_X, 164, 3, 15).fill(COLORS.sage);
      doc
        .font("Helvetica-Bold")
        .fontSize(9.5)
        .fillColor(COLORS.tealDark)
        .text("DATOS DEL CLIENTE", MARGIN_X + 12, 166, {
          width: 300,
          characterSpacing: 1.2,
          lineBreak: false
        });

      const { address, city } = extractCustomerLocation(order);
      const col1X = MARGIN_X;
      const col1W = 294;
      const col2X = 362;
      const col2W = 208;

      // Row 1
      doc.font("Helvetica-Bold").fontSize(8.5).fillColor(COLORS.tealDark);
      doc.text("Nombre:", col1X, 190, { width: 52, lineBreak: false });
      doc.text("Teléfono o Celular:", col2X, 190, { width: 84, lineBreak: false });

      doc.font("Helvetica").fontSize(9.5).fillColor(COLORS.ink);
      doc.text(String(order?.customerName || ""), col1X + 54, 189.5, { width: col1W - 54, ellipsis: true, lineBreak: false });
      doc.text(String(order?.phone || ""), col2X + 86, 189.5, { width: col2W - 86, ellipsis: true, lineBreak: false });

      doc.moveTo(col1X, 206).lineTo(col1X + col1W, 206).lineWidth(0.75).strokeColor(COLORS.borderLight).stroke();
      doc.moveTo(col2X, 206).lineTo(col2X + col2W, 206).lineWidth(0.75).strokeColor(COLORS.borderLight).stroke();

      // Row 2
      doc.font("Helvetica-Bold").fontSize(8.5).fillColor(COLORS.tealDark);
      doc.text("Dirección:", col1X, 216, { width: 52, lineBreak: false });
      doc.text("Ciudad:", col2X, 216, { width: 84, lineBreak: false });

      doc.font("Helvetica").fontSize(9.5).fillColor(COLORS.ink);
      doc.text(address, col1X + 54, 215.5, { width: col1W - 54, ellipsis: true, lineBreak: false });
      doc.text(city, col2X + 86, 215.5, { width: col2W - 86, ellipsis: true, lineBreak: false });

      doc.moveTo(col1X, 232).lineTo(col1X + col1W, 232).lineWidth(0.75).strokeColor(COLORS.borderLight).stroke();
      doc.moveTo(col2X, 232).lineTo(col2X + col2W, 232).lineWidth(0.75).strokeColor(COLORS.borderLight).stroke();

      // 3. Tabla de productos
      let cursorY = drawTableHeader(doc, 250);
      const items = Array.isArray(order?.items) ? order.items : [];
      const minRows = 5;
      const totalRowsToDraw = Math.max(items.length, minRows);

      for (let i = 0; i < totalRowsToDraw; i += 1) {
        const item = items[i] || null;
        if (!item) {
          const emptyH = 42;
          if (cursorY + emptyH > 645) break;
          cursorY += emptyH;
          doc
            .moveTo(MARGIN_X, cursorY)
            .lineTo(MARGIN_X + CONTENT_WIDTH, cursorY)
            .lineWidth(i === totalRowsToDraw - 1 ? 1 : 0.6)
            .strokeColor(i === totalRowsToDraw - 1 ? COLORS.sage : COLORS.borderLight)
            .stroke();
          continue;
        }

        const productName = formatItemProductTitle(item);
        const specs = buildItemSpecifications(item);
        const qtyText = String(Number(item.quantity || 1));
        const unitPriceText = formatMoneyAmount(item.unitPrice);
        const lineTotalText = formatMoneyAmount(item.lineTotal);

        doc.font("Helvetica").fontSize(9);
        const nameH = doc.heightOfString(productName, { width: 136 });
        doc.font("Helvetica").fontSize(8.2);
        const specsH = specs ? doc.heightOfString(specs, { width: 212 }) : 0;
        const rowH = Math.max(42, Math.ceil(Math.max(nameH, specsH)) + 20);

        if (cursorY + rowH > 645) {
          doc.addPage({ size: "LETTER", margin: 0 });
          cursorY = drawTableHeader(doc, 42);
        }

        doc.font("Helvetica").fontSize(9).fillColor(COLORS.ink);
        doc.text(qtyText, MARGIN_X + 4, cursorY + 14, { width: 34, align: "center", lineBreak: false });
        doc.text(productName, MARGIN_X + 42, cursorY + 14, { width: 136, align: "left" });

        if (specs) {
          drawFormattedSpecs(doc, specs, MARGIN_X + 182, cursorY + 14, 212);
        }

        doc.font("Helvetica").fontSize(9).fillColor(COLORS.ink);
        doc.text(unitPriceText, MARGIN_X + 398, cursorY + 14, { width: 62, align: "right", lineBreak: false });
        doc.text(lineTotalText, MARGIN_X + 464, cursorY + 14, { width: 60, align: "right", lineBreak: false });

        cursorY += rowH;
        const isLast = i === totalRowsToDraw - 1;
        doc
          .moveTo(MARGIN_X, cursorY)
          .lineTo(MARGIN_X + CONTENT_WIDTH, cursorY)
          .lineWidth(isLast ? 1 : 0.6)
          .strokeColor(isLast ? COLORS.sage : COLORS.borderLight)
          .stroke();
      }

      // 4. Pago y envío + Totales
      let bottomBlockY = Math.max(cursorY + 24, 518);
      if (bottomBlockY + 128 > 654) {
        doc.addPage({ size: "LETTER", margin: 0 });
        bottomBlockY = 48;
      }

      // Left: PAGO Y ENVÍO
      doc
        .font("Helvetica-Bold")
        .fontSize(9)
        .fillColor(COLORS.tealDark)
        .text("PAGO Y ENVÍO", MARGIN_X, bottomBlockY, {
          width: 236,
          characterSpacing: 1,
          lineBreak: false
        });

      const resolvedPayment = formatPaymentMethodLabel(
        String(order?.paymentMethod || "").trim() || String(paymentMethod || "").trim(),
        invoiceCfg.defaultPaymentMethod
      );
      const resolvedShipping = String(order?.shippingMethod || "A coordinar").trim();

      doc
        .font("Helvetica-Bold")
        .fontSize(8)
        .fillColor(COLORS.tealDark)
        .text("MÉTODO DE PAGO:", MARGIN_X, bottomBlockY + 22, { width: 236, lineBreak: false });
      doc
        .font("Helvetica")
        .fontSize(9)
        .fillColor(COLORS.ink)
        .text(resolvedPayment, MARGIN_X, bottomBlockY + 35, { width: 236, ellipsis: true, lineBreak: false });
      doc
        .moveTo(MARGIN_X, bottomBlockY + 51)
        .lineTo(MARGIN_X + 236, bottomBlockY + 51)
        .lineWidth(0.75)
        .strokeColor(COLORS.borderLight)
        .stroke();

      doc
        .font("Helvetica-Bold")
        .fontSize(8)
        .fillColor(COLORS.tealDark)
        .text("MÉTODO DE ENVÍO:", MARGIN_X, bottomBlockY + 66, { width: 236, lineBreak: false });
      doc
        .font("Helvetica")
        .fontSize(9)
        .fillColor(COLORS.ink)
        .text(resolvedShipping, MARGIN_X, bottomBlockY + 79, { width: 236, ellipsis: true, lineBreak: false });
      doc
        .moveTo(MARGIN_X, bottomBlockY + 95)
        .lineTo(MARGIN_X + 236, bottomBlockY + 95)
        .lineWidth(0.75)
        .strokeColor(COLORS.borderLight)
        .stroke();

      // Right: Totals box
      const totalsX = 308;
      const totalsW = 262;
      doc.rect(totalsX, bottomBlockY, totalsW, 78).fill(COLORS.sageLight);

      const discountVal = Number(order?.discountTotal || 0);
      const grossSubtotalVal = Number(order?.grossSubtotal || 0) > 0
        ? Number(order.grossSubtotal)
        : Number(order?.subtotal || 0) + discountVal;
      const shippingVal = Number(order?.shippingCost || 0);
      const totalVal = Number(order?.total || 0);

      const summaryRows = [
        { label: "SUBTOTAL", value: formatMoneyAmount(grossSubtotalVal) },
        { label: "DESCUENTO", value: discountVal > 0 ? `-${formatMoneyAmount(discountVal)}` : formatMoneyAmount(0) },
        { label: "ENVÍO", value: formatMoneyAmount(shippingVal) }
      ];

      summaryRows.forEach((row, idx) => {
        const rowY = bottomBlockY + 11 + idx * 23;
        doc
          .font("Helvetica-Bold")
          .fontSize(8.5)
          .fillColor(COLORS.tealDark)
          .text(row.label, totalsX + 14, rowY, { width: 110, lineBreak: false });

        doc
          .font("Helvetica-Bold")
          .fontSize(8.5)
          .fillColor(COLORS.tealDark)
          .text("RD$", totalsX + 130, rowY, { width: 28, lineBreak: false });

        doc
          .font("Helvetica")
          .fontSize(9.5)
          .fillColor(COLORS.tealDark)
          .text(row.value, totalsX + 160, rowY - 0.5, {
            width: 88,
            align: "right",
            lineBreak: false
          });

        doc
          .moveTo(totalsX + 162, rowY + 13)
          .lineTo(totalsX + 248, rowY + 13)
          .lineWidth(0.6)
          .strokeColor(COLORS.sageRule)
          .stroke();
      });

      const totalBoxY = bottomBlockY + 78;
      doc.rect(totalsX, totalBoxY, totalsW, 50).fill(COLORS.tealDark);
      doc.rect(totalsX, totalBoxY, 3, 50).fill(COLORS.gold);

      doc
        .font("Helvetica-Bold")
        .fontSize(11)
        .fillColor(COLORS.white)
        .text("TOTAL", totalsX + 14, totalBoxY + 18, {
          width: 90,
          characterSpacing: 1,
          lineBreak: false
        });

      doc
        .font("Helvetica-Bold")
        .fontSize(10.5)
        .fillColor(COLORS.white)
        .text("RD$", totalsX + 112, totalBoxY + 18.5, { width: 32, lineBreak: false });

      doc
        .font("Helvetica-Bold")
        .fontSize(13)
        .fillColor(COLORS.white)
        .text(formatMoneyAmount(totalVal), totalsX + 146, totalBoxY + 16.5, {
          width: 102,
          align: "right",
          lineBreak: false
        });

      doc
        .moveTo(totalsX + 146, totalBoxY + 34)
        .lineTo(totalsX + 248, totalBoxY + 34)
        .lineWidth(0.75)
        .strokeColor(COLORS.headerRule)
        .stroke();

      // 5 & 6. Warranty & Footer
      drawFooterAndWarranty(doc, invoiceCfg);

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

module.exports = {
  DEFAULT_INVOICE_CONFIG,
  normalizeInvoiceConfig,
  buildSampleInvoiceOrder,
  buildOrderInvoicePdfBuffer,
  formatInvoiceNumber,
  formatInvoiceDate,
  formatMoneyAmount,
  formatPaymentMethodLabel,
  extractCustomerLocation,
  buildItemSpecifications
};
