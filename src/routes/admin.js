const fs = require("fs");
const path = require("path");
const express = require("express");
const bcrypt = require("bcryptjs");
const multer = require("multer");
const sharp = require("sharp");
const AdminUser = require("../models/AdminUser");
const Product = require("../models/Product");
const Category = require("../models/Category");
const Review = require("../models/Review");
const SiteSettings = require("../models/SiteSettings");
const defaultFaq = require("../services/default-faq");
const Order = require("../models/Order");
const { pool } = require("../config/db");
const {
  buildOrderInvoicePdfBuffer,
  formatInvoiceNumber,
  normalizeInvoiceConfig,
  buildSampleInvoiceOrder,
  extractCustomerLocation,
  buildItemSpecifications,
  formatInvoiceDate,
  formatPaymentMethodLabel
} = require("../services/orderInvoicePdf");
const { resolveEffectivePricing } = require("../utils/pricing");
const { requireAdmin, redirectIfLoggedIn } = require("../middlewares/auth");
const { attachAdminAccess } = require("../middlewares/adminAuthorization");
const adminCsrf = require("../middlewares/adminCsrf");
const safePublicUrl = require("../utils/safePublicUrl");
const { saveCatalogProduct, removeCatalogProduct } = require("../services/catalogSku");
const slugify = require("../utils/slugify");
const { normalizeFontOptions, MOON_CHARM_FONT_PRESET } = require("../services/engraving");
const { normalizeVolumeDiscounts, buildVolumeDiscountsFromBody } = require("../utils/volumeDiscounts");
const {
  IMAGE_UPLOAD_MAX_SIZE_MB,
  VIDEO_UPLOAD_MAX_SIZE_MB,
  isOptimizableVideoMime,
  optimizeUploadedVideo
} = require("../services/videoOptimizer");

const router = express.Router();

const UPLOAD_ROOT = path.join(__dirname, "../../public/uploads");
const UPLOAD_MAX_SIZE_MB = IMAGE_UPLOAD_MAX_SIZE_MB;
const ALLOWED_UPLOAD_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "video/mp4",
  "video/webm",
  "video/quicktime"
]);
const ALLOWED_FONT_EXTS = new Set([".ttf", ".otf", ".woff2", ".woff"]);
const ALLOWED_FONT_MIMES = new Set([
  "font/ttf",
  "font/otf",
  "font/woff",
  "font/woff2",
  "application/font-sfnt",
  "application/x-font-ttf",
  "application/x-font-opentype",
  "application/font-woff",
  "application/font-woff2",
  "application/octet-stream"
]);

function isFontUpload(file) {
  if (!file) return false;
  const field = String(file.fieldname || "");
  const ext = path.extname(String(file.originalname || "")).toLowerCase();
  return field.startsWith("fontFile") && ALLOWED_FONT_EXTS.has(ext) && ALLOWED_FONT_MIMES.has(String(file.mimetype || ""));
}

function ensureUploadDirs() {
  fs.mkdirSync(path.join(UPLOAD_ROOT, "images"), { recursive: true });
  fs.mkdirSync(path.join(UPLOAD_ROOT, "videos"), { recursive: true });
  fs.mkdirSync(path.join(UPLOAD_ROOT, "fonts"), { recursive: true });
}

function safeFilename(originalName = "archivo") {
  const parsed = path.parse(originalName);
  const base = String(parsed.name || "archivo")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "archivo";

  return base;
}

function extensionFromMime(mimeType = "") {
  const map = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "video/mp4": ".mp4",
    "video/webm": ".webm",
    "video/quicktime": ".mov",
    "font/ttf": ".ttf",
    "font/otf": ".otf",
    "font/woff": ".woff",
    "font/woff2": ".woff2"
  };

  return map[mimeType] || "";
}

ensureUploadDirs();

const uploadStorage = multer.diskStorage({
  destination(req, file, cb) {
    const folder = isFontUpload(file)
      ? "fonts"
      : (String(file.mimetype || "").startsWith("video/") ? "videos" : "images");
    const destination = path.join(UPLOAD_ROOT, folder);
    fs.mkdirSync(destination, { recursive: true });
    cb(null, destination);
  },
  filename(req, file, cb) {
    const ext = path.extname(file.originalname || "").toLowerCase() || extensionFromMime(file.mimetype);
    const name = safeFilename(file.originalname);
    const unique = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    cb(null, `${name}-${unique}${ext}`);
  }
});

const upload = multer({
  storage: uploadStorage,
  limits: {
    fileSize: VIDEO_UPLOAD_MAX_SIZE_MB * 1024 * 1024,
    files: 40
  },
  fileFilter(req, file, cb) {
    if (isFontUpload(file)) return cb(null, true);
    if (!ALLOWED_UPLOAD_TYPES.has(file.mimetype)) {
      return cb(new Error("Tipo de archivo no permitido. Usa imágenes JPG, PNG, WEBP, GIF, videos MP4/WEBM/MOV o fuentes TTF/OTF/WOFF2."));
    }

    return cb(null, true);
  }
});

async function optimizeUploadedImages(req, res, next) {
  const files = Array.isArray(req.files) ? req.files : [];
  const maxImageBytes = UPLOAD_MAX_SIZE_MB * 1024 * 1024;
  for (const file of files) {
    const mime = String(file?.mimetype || "").toLowerCase();
    if (!isOptimizableVideoMime(mime) && Number(file?.size || 0) > maxImageBytes) {
      for (const f of files) {
        if (f?.path) await fs.promises.rm(f.path, { force: true }).catch(() => {});
      }
      return res.status(413).send(`Las imágenes, GIFs y fuentes no pueden superar ${UPLOAD_MAX_SIZE_MB} MiB por archivo.`);
    }
  }

  for (const file of files) {
    const mime = String(file?.mimetype || "").toLowerCase();
    if (!file?.path) continue;
    if (["image/png", "image/jpeg", "image/webp"].includes(mime)) {
      try {
        const pipeline = sharp(file.path, { failOn: "none" })
          .rotate()
          .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true });
        const buffer = mime === "image/png"
          ? await pipeline.png({ compressionLevel: 9, palette: true, quality: 85 }).toBuffer()
          : mime === "image/webp"
            ? await pipeline.webp({ quality: 82 }).toBuffer()
            : await pipeline.jpeg({ quality: 82, mozjpeg: true }).toBuffer();
        if (buffer.length > 0 && buffer.length < file.size) {
          fs.writeFileSync(file.path, buffer);
          file.size = buffer.length;
        }
      } catch (_err) {
        // Keep original uploaded file if optimization fails
      }
    } else if (isOptimizableVideoMime(mime)) {
      const result = await optimizeUploadedVideo(file.path, { mimeType: mime });
      if (result.optimized) {
        file.path = result.finalPath;
        file.filename = result.finalFilename;
        file.mimetype = result.finalMimeType;
        file.size = result.finalSize;
      }
    }
  }
  return next();
}

function uploadedFilePath(file) {
  if (!file) return "";

  const folder = isFontUpload(file)
    ? "fonts"
    : (String(file.mimetype || "").startsWith("video/") ? "videos" : "images");
  return `/uploads/${folder}/${file.filename}`;
}

function uploadedFiles(req, fieldName) {
  return (req.files || []).filter((file) => file.fieldname === fieldName);
}

function uploadedFile(req, fieldName) {
  return uploadedFiles(req, fieldName)[0] || null;
}

function uploadedIndexedFile(req, prefix, index) {
  return uploadedFile(req, `${prefix}${index}`) || uploadedFile(req, `${prefix}[]`) || null;
}

function resolveUploadedOrBody(req, fieldName, bodyValue = "") {
  const file = uploadedFile(req, fieldName);
  return uploadedFilePath(file) || String(bodyValue || "").trim();
}


const GENDER_OPTIONS = [
  { value: "", label: "Sin género específico" },
  { value: "hombre", label: "Hombres" },
  { value: "mujer", label: "Mujeres" },
  { value: "ninos", label: "Niñ@s" },
  { value: "animales", label: "Animales" }
];

function toBoolean(value) {
  return value === "on" || value === "true" || value === true;
}

function toNumber(value, fallback = 0) {
  if (value === undefined || value === null || value === "") return fallback;

  let raw = String(value).trim();

  if (!raw) return fallback;

  raw = raw
    .replace(/RD\$/gi, "")
    .replace(/\s+/g, "")
    .replace(/,/g, "");

  const parsed = Number(raw);
  return Number.isNaN(parsed) ? fallback : parsed;
}

function parseCustomizationPriceDeltaMinor(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return 0;
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) return null;
  const [whole, fraction = ""] = raw.split(".");
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(minor) && minor <= 100_000_000 ? minor : null;
}

function normalizeGender(value = "") {
  return String(value || "").trim().toLowerCase();
}

function normalizeComparable(value = "") {
  return String(value || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
}

const isGenderCategoryAdmin = require("../utils/hiddenCategory");

function productCategoryList(categories = []) {
  return categories.filter((category) => !isGenderCategoryAdmin(category));
}

function normalizeTags(csv = "") {
  return String(csv)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function ensureArray(value) {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function buildVariantsFromBody(body, req = null) {
  const labels = ensureArray(body.variantLabel);
  const optionNames = ensureArray(body.variantOptionName);
  const optionValues = ensureArray(body.variantOptionValue);
  const optionNames2 = ensureArray(body.variantOptionName2);
  const optionValues2 = ensureArray(body.variantOptionValue2);
  const attributesJsonList = ensureArray(body.variantAttributesJson);
  const prices = ensureArray(body.variantPrice);
  const comparePrices = ensureArray(body.variantCompareAtPrice);
  const stocks = ensureArray(body.variantStock);
  const imageUrls = ensureArray(body.variantImageUrl);
  const outOfStocks = ensureArray(body.variantOutOfStock);

  const maxLength = Math.max(
    labels.length,
    optionNames.length,
    optionValues.length,
    optionNames2.length,
    optionValues2.length,
    attributesJsonList.length,
    prices.length,
    comparePrices.length,
    stocks.length,
    imageUrls.length,
    outOfStocks.length
  );

  const variants = [];

  for (let i = 0; i < maxLength; i++) {
    let parsedAttrs = [];
    if (attributesJsonList[i]) {
      try {
        const raw = JSON.parse(String(attributesJsonList[i]));
        if (Array.isArray(raw)) {
          parsedAttrs = raw
            .map((entry) => ({
              name: String(entry?.name || "").trim(),
              value: String(entry?.value || "").trim()
            }))
            .filter((entry) => entry.name && entry.value);
        }
      } catch {}
    }

    const rawLabel = String(labels[i] || "").trim();
    const optionName = String(optionNames[i] || "").trim() || (parsedAttrs[0]?.name || "");
    const optionValue = String(optionValues[i] || "").trim() || (parsedAttrs[0]?.value || "");
    const optionName2 = String(optionNames2[i] || "").trim() || (parsedAttrs[1]?.name || "");
    const optionValue2 = String(optionValues2[i] || "").trim() || (parsedAttrs[1]?.value || "");
    const label = rawLabel || (parsedAttrs.length
      ? parsedAttrs.map((a) => a.value).join(" · ")
      : (optionValue && optionValue2 ? `${optionValue} · ${optionValue2}` : optionValue));
    const uploadedVariantImage = req ? uploadedIndexedFile(req, "variantImageFile", i) : null;
    const imageUrl = uploadedFilePath(uploadedVariantImage) || String(imageUrls[i] || "").trim();
    const hasContent =
      label || optionName || optionValue || optionName2 || optionValue2 || parsedAttrs.length || imageUrl || prices[i] || comparePrices[i] || stocks[i];

    if (!hasContent) continue;

    const variantRecord = {
      label,
      optionName,
      optionValue,
      price: toNumber(prices[i], 0),
      compareAtPrice: toNumber(comparePrices[i], 0),
      stock: toNumber(stocks[i], 0),
      imageUrl,
      outOfStock: String(outOfStocks[i] || "") === "true"
    };
    if (optionName2) variantRecord.optionName2 = optionName2;
    if (optionValue2) variantRecord.optionValue2 = optionValue2;
    if (parsedAttrs.length) variantRecord.attributes = parsedAttrs;

    variants.push(variantRecord);
  }

  return variants;
}

function buildCustomizationFieldsFromBody(body) {
  const keys = ensureArray(body.customKey);
  const labels = ensureArray(body.customLabel);
  const placeholders = ensureArray(body.customPlaceholder);
  const requireds = ensureArray(body.customRequired);
  const allowPhotos = ensureArray(body.customAllowPhoto);
  const maxLengths = ensureArray(body.customMaxLength);
  const priceDeltas = ensureArray(body.customPriceDelta);

  const maxLength = Math.max(
    keys.length,
    labels.length,
    placeholders.length,
    requireds.length,
    maxLengths.length,
    priceDeltas.length
  );

  const fields = [];
  let requiredIndex = 0;
  let photoIndex = 0;

  for (let i = 0; i < maxLength; i++) {
    const key = String(keys[i] || "").trim();
    const label = String(labels[i] || "").trim();
    const placeholder = String(placeholders[i] || "").trim();

    if (!key && !label && !placeholder) continue;

    const requiredValue = String(requireds[requiredIndex] || "");
    let required = requiredValue === "true";
    requiredIndex += 1;
    if (requiredValue === "false" && String(requireds[requiredIndex] || "") === "true") {
      required = true;
      requiredIndex += 1;
    }

    const photoValue = String(allowPhotos[photoIndex] ?? "");
    let allowPhoto = photoValue === "" ? true : photoValue === "true";
    if (photoValue !== "") {
      photoIndex += 1;
      if (photoValue === "false" && String(allowPhotos[photoIndex] || "") === "true") {
        allowPhoto = true;
        photoIndex += 1;
      }
    }

    fields.push({
      key,
      label,
      placeholder,
      required,
      allowPhoto,
      maxLength: toNumber(maxLengths[i], 100),
      priceDeltaMinor: parseCustomizationPriceDeltaMinor(priceDeltas[i])
    });
  }

  return fields;
}

function buildPhotoCustomizationFieldsFromBody(body) {
  const keys = ensureArray(body.photoSlotKey);
  const labels = ensureArray(body.photoSlotLabel);
  const sides = ensureArray(body.photoSlotSide);
  const priceDeltas = ensureArray(body.photoSlotPriceDelta);
  const maxLength = Math.max(keys.length, labels.length, sides.length, priceDeltas.length);
  const slots = [];

  for (let i = 0; i < maxLength; i++) {
    const side = String(sides[i] || "").trim().slice(0, 60);
    const label = String(labels[i] || "").trim().slice(0, 120) || side;
    const rawKey = String(keys[i] || "").trim().slice(0, 60);

    if (!rawKey && !label && !side) continue;

    slots.push({
      key: rawKey || `foto_${slots.length + 1}`,
      label: label || `Imagen ${slots.length + 1}`,
      side,
      priceDeltaMinor: parseCustomizationPriceDeltaMinor(priceDeltas[i])
    });
  }

  return slots;
}

function buildFontOptionsFromBody(body, req = null) {
  const names = ensureArray(body.fontName);
  const previews = ensureArray(body.fontPreviewText);
  const imageUrls = ensureArray(body.fontPreviewImageUrl);
  const fontFileUrls = ensureArray(body.fontFileUrl);
  const actives = ensureArray(body.fontActive);

  const maxLength = Math.max(names.length, previews.length, imageUrls.length, fontFileUrls.length);
  const fonts = [];
  let activeIndex = 0;

  for (let i = 0; i < maxLength; i++) {
    const activeValue = String(actives[activeIndex] ?? "");
    let active = activeValue === "" ? true : activeValue === "true";
    if (activeValue !== "") {
      activeIndex += 1;
      if (activeValue === "false" && String(actives[activeIndex] || "") === "true") {
        active = true;
        activeIndex += 1;
      }
    }

    const name = String(names[i] || "").trim();
    const previewText = String(previews[i] || "").trim();
    const uploadedFontImage = req ? uploadedIndexedFile(req, "fontPreviewImageFile", i) : null;
    const previewImageUrl = uploadedFilePath(uploadedFontImage) || String(imageUrls[i] || "").trim();
    const uploadedFontFile = req ? uploadedIndexedFile(req, "fontFile", i) : null;
    const fontFileUrl = uploadedFilePath(uploadedFontFile) || String(fontFileUrls[i] || "").trim();

    if (!name && !previewText && !previewImageUrl && !fontFileUrl) continue;

    const record = {
      name,
      previewText,
      previewImageUrl,
      active
    };
    if (fontFileUrl) record.fontFileUrl = fontFileUrl;
    fonts.push(record);
  }

  return fonts;
}

function buildGalleryFromBody(body, req = null) {
  const urls = ensureArray(body.galleryUrl);
  const types = ensureArray(body.galleryType);
  const alts = ensureArray(body.galleryAltText);

  const maxLength = Math.max(urls.length, types.length, alts.length);
  const gallery = [];

  for (let i = 0; i < maxLength; i++) {
    const url = String(urls[i] || "").trim();
    const type = String(types[i] || "image").trim() || "image";
    const altText = String(alts[i] || "").trim();

    if (!url) continue;

    gallery.push({
      url,
      type,
      altText
    });
  }

  if (req) {
    uploadedFiles(req, "galleryFiles").forEach((file) => {
      gallery.push({
        url: uploadedFilePath(file),
        type: String(file.mimetype || "").startsWith("video/") ? "video" : "image",
        altText: body.name ? `Galería de ${body.name}` : ""
      });
    });
  }

  return gallery;
}

function buildShippingOptionsFromBody(body) {
  const names = ensureArray(body.shippingName);
  const descriptions = ensureArray(body.shippingDescription);
  const prices = ensureArray(body.shippingPrice);
  const actives = ensureArray(body.shippingActive);

  const maxLength = Math.max(
    names.length,
    descriptions.length,
    prices.length,
    actives.length
  );

  const shippingOptions = [];

  for (let i = 0; i < maxLength; i++) {
    const name = String(names[i] || "").trim();
    const description = String(descriptions[i] || "").trim();

    if (!name && !description && !prices[i]) continue;

    shippingOptions.push({
      name,
      description,
      price: toNumber(prices[i], 0),
      active: String(actives[i] || "") === "true"
    });
  }

  return shippingOptions;
}


function buildPersonalizedVisualsFromBody(body = {}, req = null) {
  const titles = ensureArray(body.personalizedVisualTitle);
  const imageUrls = ensureArray(body.personalizedVisualImageUrl);
  const linkUrls = ensureArray(body.personalizedVisualLinkUrl);

  const maxLength = Math.max(4, titles.length, imageUrls.length, linkUrls.length);
  const visuals = [];

  for (let i = 0; i < maxLength; i++) {
    const title = String(titles[i] || "").trim();
    const linkUrl = String(linkUrls[i] || "").trim();
    const imageUrl = req
      ? resolveUploadedOrBody(req, `personalizedVisualFile${i}`, imageUrls[i] || "")
      : String(imageUrls[i] || "").trim();

    if (!title && !imageUrl && !linkUrl) continue;

    visuals.push({
      title,
      imageUrl,
      linkUrl
    });
  }

  return visuals;
}

function buildHomeStepsFromBody(body = {}) {
  const numbers = ensureArray(body.stepNumber);
  const titles = ensureArray(body.stepTitle);
  const texts = ensureArray(body.stepText);
  const maxLength = Math.max(3, numbers.length, titles.length, texts.length);
  const steps = [];

  for (let i = 0; i < maxLength; i++) {
    const fallbackNumber = String(i + 1).padStart(2, "0");
    const number = String(numbers[i] || fallbackNumber).trim();
    const title = String(titles[i] || "").trim();
    const text = String(texts[i] || "").trim();
    if (!number && !title && !text) continue;
    steps.push({ number, title, text });
  }

  return steps;
}

function resolveDefaultFonts(settings = {}) {
  if (Array.isArray(settings?.defaultFonts) && settings.defaultFonts.length) {
    return settings.defaultFonts;
  }
  return MOON_CHARM_FONT_PRESET.map((f) => ({
    name: f.name,
    previewText: f.previewText || "Aa",
    previewImageUrl: "",
    fontFileUrl: "",
    active: true
  }));
}

function settingsFormDataFromSettings(settings = {}) {
  return {
    faqItems: Array.isArray(settings.faqItems) ? settings.faqItems : defaultFaq,
    brandName: settings?.brandName || "",
    slogan: settings?.slogan || "",
    collectionLinkText: settings?.collectionLinkText || "",
    fragranceButtonText: settings?.fragranceButtonText || "",
    fragranceButtonUrl: settings?.fragranceButtonUrl || "",
    filterLabel: settings?.filterLabel || "",
    clearLabel: settings?.clearLabel || "",
    searchHint: settings?.searchHint || "",
    heroLogoUrl: settings?.heroLogoUrl || "",
    footerLogoUrl: settings?.footerLogoUrl || "",
    topbarText: settings?.topbarText || "Envíos disponibles en RD • Joyas con intención • Personalizados con estilo",
    seasonBanner: settings.seasonBanner || {},
    email: settings?.email || "",
    whatsapp: settings?.whatsapp || "",
    phone: settings?.phone || "",
    instagram: settings?.instagram || "",
    tiktok: settings?.tiktok || "",
    facebook: settings?.facebook || "",
    aboutTitle: settings?.aboutTitle || "",
    aboutSubtitle: settings?.aboutSubtitle || "",
    aboutText: settings?.aboutText || "",
    aboutImageUrl: settings?.aboutImageUrl || "",
    storyButtonText: settings?.storyButtonText || "Descubre la colección",
    storyButtonUrl: settings?.storyButtonUrl || "/shop",
    heroTitle: settings?.heroTitle || "",
    heroSubtitle: settings?.heroSubtitle || "",
    heroImageUrl: settings?.heroImageUrl || "",
    heroVideoUrl: settings?.heroVideoUrl || "",
    heroMediaOverText: Boolean(settings?.heroMediaOverText),
    heroButtonText: settings?.heroButtonText || "Ver la colección",
    heroButtonUrl: settings?.heroButtonUrl || "/shop",
    heroSecondaryButtonText: settings?.heroSecondaryButtonText || "Nuestra esencia",
    heroSecondaryButtonUrl: settings?.heroSecondaryButtonUrl || "#historia",
    marqueeText: settings?.marqueeText || "Joyas con intención ✦ Hecho a mano ✦ GATON ✦ Personalizados",
    collectionsEyebrow: settings?.collectionsEyebrow || "Explora",
    collectionsTitle: settings?.collectionsTitle || "Nuestras colecciones",
    discoverTitle: settings?.discoverTitle || "Joyas que cuentan tu historia",
    discoverText: settings?.discoverText || "Piezas únicas y fragancias diseñadas para regalar, recordar y hacer cada momento inolvidable.",
    catalogEyebrow: settings?.catalogEyebrow || "Catálogo",
    catalogTitle: settings?.catalogTitle || "Joyería",
    catalogText: settings?.catalogText || "Cada pieza está pensada para acompañarte. Selecciona, agrega al carrito y finaliza tu pedido por WhatsApp.",
    fragranceEyebrow: settings?.fragranceEyebrow || "Fragancias de autor",
    fragranceTitle: settings?.fragranceTitle || "Una esencia para cada historia",
    fragranceText: settings?.fragranceText || "Aromas envolventes que complementan tu estilo. Edición limitada, embotellados con intención.",
    stepsEyebrow: settings?.stepsEyebrow || "¿Cómo pedir?",
    stepsTitle: settings?.stepsTitle || "Tu pedido en 3 pasos",
    steps: settings?.steps || [],
    testimonialsEyebrow: settings?.testimonialsEyebrow || "Clientes",
    testimonialsTitle: settings?.testimonialsTitle || "Lo que dicen de GATON",
    contactEyebrow: settings?.contactEyebrow || "Contáctanos",
    contactTitle: settings?.contactTitle || "Hablemos de tu próxima joya",
    contactText: settings?.contactText || "¿Quieres una pieza personalizada o tienes dudas sobre un producto? Escríbenos y te respondemos en breve.",
    instagramHandle: settings?.instagramHandle || "@gaton.do",
    locationText: settings?.locationText || "Santo Domingo, RD",
    shippingText: settings?.shippingText || "A todo el país DO",
    personalizedTitle: settings?.personalizedTitle || "Personaliza tus joyas, cuenta tu historia.",
    personalizedText: settings?.personalizedText || "Grabamos nombres, iniciales, fechas o palabras especiales y convertimos una pieza en un recuerdo para siempre.",
    personalizedButtonText: settings?.personalizedButtonText || "Personalizar ahora",
    personalizedButtonUrl: settings?.personalizedButtonUrl || "/shop?q=personalizado",
    personalizedVisuals: settings?.personalizedVisuals || [],
    logoUrl: settings?.logoUrl || "",
    primaryFont: settings?.primaryFont || "Times New Roman",
    secondaryFont: settings?.secondaryFont || "Open Sans",
    shippingOptions: settings?.shippingOptions || [],
    defaultFonts: resolveDefaultFonts(settings)
  };
}

function settingsFormDataFromBody(body = {}, req = null) {
  return {
    faqItems: ensureArray(body.faqQuestion).map((question, index) => ({
      question: String(question || "").trim().slice(0, 200),
      answer: String(ensureArray(body.faqAnswer)[index] || "").trim().slice(0, 2000)
    })).filter(item => item.question || item.answer),
    brandName: body.brandName || "",
    slogan: body.slogan || "",
    collectionLinkText: body.collectionLinkText || "",
    fragranceButtonText: body.fragranceButtonText || "",
    fragranceButtonUrl: body.fragranceButtonUrl || "",
    filterLabel: body.filterLabel || "",
    clearLabel: body.clearLabel || "",
    searchHint: body.searchHint || "",
    heroLogoUrl: body.heroLogoUrl || "",
    footerLogoUrl: body.footerLogoUrl || "",
    topbarText: body.topbarText || "",
    email: body.email || "",
    whatsapp: body.whatsapp || "",
    phone: body.phone || "",
    instagram: body.instagram || "",
    tiktok: body.tiktok || "",
    facebook: body.facebook || "",
    aboutTitle: body.aboutTitle || "",
    aboutSubtitle: body.aboutSubtitle || "",
    aboutText: body.aboutText || "",
    aboutImageUrl: req ? resolveUploadedOrBody(req, "aboutImageFile", body.aboutImageUrl) : body.aboutImageUrl || "",
    storyButtonText: body.storyButtonText || "Descubre la colección",
    storyButtonUrl: body.storyButtonUrl || "/shop",
    heroTitle: body.heroTitle || "",
    heroSubtitle: body.heroSubtitle || "",
    heroImageUrl: req ? resolveUploadedOrBody(req, "heroImageFile", body.heroImageUrl) : body.heroImageUrl || "",
    heroVideoUrl: req ? resolveUploadedOrBody(req, "heroVideoFile", body.heroVideoUrl) : body.heroVideoUrl || "",
    heroMediaOverText: toBoolean(body.heroMediaOverText),
    heroButtonText: body.heroButtonText || "Ver la colección",
    heroButtonUrl: body.heroButtonUrl || "/shop",
    heroSecondaryButtonText: body.heroSecondaryButtonText || "Nuestra esencia",
    heroSecondaryButtonUrl: body.heroSecondaryButtonUrl || "#historia",
    marqueeText: body.marqueeText || "Joyas con intención ✦ Hecho a mano ✦ GATON ✦ Personalizados",
    collectionsEyebrow: body.collectionsEyebrow || "Explora",
    collectionsTitle: body.collectionsTitle || "Nuestras colecciones",
    discoverTitle: body.discoverTitle || "Joyas que cuentan tu historia",
    discoverText: body.discoverText || "Piezas únicas y fragancias diseñadas para regalar, recordar y hacer cada momento inolvidable.",
    catalogEyebrow: body.catalogEyebrow || "Catálogo",
    catalogTitle: body.catalogTitle || "Joyería",
    catalogText: body.catalogText || "Cada pieza está pensada para acompañarte. Selecciona, agrega al carrito y finaliza tu pedido por WhatsApp.",
    fragranceEyebrow: body.fragranceEyebrow || "Fragancias de autor",
    fragranceTitle: body.fragranceTitle || "Una esencia para cada historia",
    fragranceText: body.fragranceText || "Aromas envolventes que complementan tu estilo. Edición limitada, embotellados con intención.",
    stepsEyebrow: body.stepsEyebrow || "¿Cómo pedir?",
    stepsTitle: body.stepsTitle || "Tu pedido en 3 pasos",
    steps: buildHomeStepsFromBody(body),
    testimonialsEyebrow: body.testimonialsEyebrow || "Clientes",
    testimonialsTitle: body.testimonialsTitle || "Lo que dicen de GATON",
    contactEyebrow: body.contactEyebrow || "Contáctanos",
    contactTitle: body.contactTitle || "Hablemos de tu próxima joya",
    contactText: body.contactText || "¿Quieres una pieza personalizada o tienes dudas sobre un producto? Escríbenos y te respondemos en breve.",
    instagramHandle: body.instagramHandle || "@gaton.do",
    locationText: body.locationText || "Santo Domingo, RD",
    shippingText: body.shippingText || "A todo el país DO",
    personalizedTitle: body.personalizedTitle || "Personaliza tus joyas, cuenta tu historia.",
    personalizedText: body.personalizedText || "Grabamos nombres, iniciales, fechas o palabras especiales y convertimos una pieza en un recuerdo para siempre.",
    personalizedButtonText: body.personalizedButtonText || "Personalizar ahora",
    personalizedButtonUrl: body.personalizedButtonUrl || "/shop?q=personalizado",
    personalizedVisuals: buildPersonalizedVisualsFromBody(body, req),
    logoUrl: body.logoUrl || "",
    primaryFont: body.primaryFont || "Times New Roman",
    secondaryFont: body.secondaryFont || "Open Sans",
    shippingOptions: buildShippingOptionsFromBody(body),
    defaultFonts: buildFontOptionsFromBody(body, req)
  };
}

function normalizeCategoryIdsFromBody(body = {}) {
  const raw = [
    ...ensureArray(body.categoryIds),
    ...ensureArray(body.categoryId)
  ]
    .map((val) => String(val || "").trim())
    .filter(Boolean);
  return Array.from(new Set(raw));
}

function normalizeGendersFromBody(body = {}) {
  const raw = [
    ...ensureArray(body.genders),
    ...ensureArray(body.gender)
  ]
    .map((val) => normalizeGender(val))
    .filter(Boolean);
  return Array.from(new Set(raw));
}

function productFormDataFromBody(body = {}, req = null) {
  const categoryIds = normalizeCategoryIdsFromBody(body);
  const genders = normalizeGendersFromBody(body);
  return {
    name: body.name || "",
    slug: body.slug || "",
    shortDescription: body.shortDescription || "",
    description: body.description || "",
    categoryId: categoryIds[0] || "",
    categoryIds,
    gender: genders[0] || "",
    genders,
    tags: body.tags || "",
    basePrice: body.basePrice || 0,
    compareAtPrice: body.compareAtPrice || 0,
    mainImageUrl: req ? resolveUploadedOrBody(req, "mainImageFile", body.mainImageUrl) : body.mainImageUrl || "",
    videoUrl: req ? resolveUploadedOrBody(req, "videoFile", body.videoUrl) : body.videoUrl || "",
    stock: body.stock || 0,
    featured: toBoolean(body.featured),
    bestSeller: toBoolean(body.bestSeller),
    isNew: toBoolean(body.isNew),
    active: body.active === undefined ? true : toBoolean(body.active),
    outOfStock: toBoolean(body.outOfStock),
    hasVariants: toBoolean(body.hasVariants),
    hasCustomization: toBoolean(body.hasCustomization),
    customizationInstructions: String(body.customizationInstructions || "").trim().slice(0, 3000),
    allowPhotoCustomization: toBoolean(body.allowPhotoCustomization),
    allowPhotoPerField: toBoolean(body.allowPhotoPerField),
    volumeDiscounts: buildVolumeDiscountsFromBody(body),
    variants: buildVariantsFromBody(body, req),
    customizationFields: buildCustomizationFieldsFromBody(body),
    photoCustomizationFields: buildPhotoCustomizationFieldsFromBody(body),
    fontOptions: buildFontOptionsFromBody(body, req),
    gallery: buildGalleryFromBody(body, req)
  };
}

router.get("/login", redirectIfLoggedIn, adminCsrf, (req, res) => {
  res.render("admin/login", {
    error: null
  });
});

router.post("/login", redirectIfLoggedIn, adminCsrf, async (req, res) => {
  const { email, password } = req.body;

  const admin = await AdminUser.findOne({
    email: String(email || "").toLowerCase().trim(),
    active: true
  });

  if (!admin) {
    return res.status(401).render("admin/login", {
      error: "Credenciales incorrectas"
    });
  }

  const validPassword = await bcrypt.compare(password, admin.passwordHash);

  if (!validPassword) {
    return res.status(401).render("admin/login", {
      error: "Credenciales incorrectas"
    });
  }

  return req.session.regenerate((error) => {
    if (error) return res.status(500).render("admin/login", { error: "No se pudo iniciar la sesión. Inténtalo de nuevo." });
    req.session.adminId = admin._id.toString();
    req.session.adminEmail = admin.email;
    req.session.mustChangePassword = Boolean(admin.mustChangePassword);
    return req.session.save((saveError) => {
      if (saveError) return res.status(500).render("admin/login", { error: "No se pudo iniciar la sesión. Inténtalo de nuevo." });
      return res.redirect(admin.mustChangePassword ? "/admin/account/password?required=1" : "/admin/dashboard");
    });
  });
});

router.use(requireAdmin, adminCsrf, attachAdminAccess);

router.post("/logout", requireAdmin, (req, res) => {
  req.session.destroy(() => {
    res.redirect("/admin/login");
  });
});

router.get("/dashboard", requireAdmin, async (req, res) => {
  const [
    productCount,
    categoryCount,
    reviewCount,
    pendingReviewCount,
    adminCount,
    orderCount,
    pendingOrderCount,
    siteSettings
  ] = await Promise.all([
    Product.countDocuments(),
    Category.countDocuments(),
    Review.countDocuments(),
    Review.countDocuments({ approved: false }),
    AdminUser.countDocuments(),
    Order.countDocuments(),
    Order.countDocuments({ status: "pending" }),
    SiteSettings.findOne().lean()
  ]);

  res.render("admin/dashboard", {
    productCount,
    categoryCount,
    reviewCount,
    pendingReviewCount,
    adminCount,
    orderCount,
    pendingOrderCount,
    siteSettings
  });
});

/* =========================
   CATEGORÍAS
========================= */

router.get("/categories", requireAdmin, async (req, res) => {
  const categories = await Category.find().sort({ sortOrder: 1, name: 1 }).lean();

  res.render("admin/categories/index", {
    categories
  });
});

router.get("/categories/new", requireAdmin, async (req, res) => {
  const categories = await Category.find().sort({ sortOrder: 1, name: 1 }).lean();

  res.render("admin/categories/new", {
    categories,
    error: null,
    formData: {
      name: "",
      slug: "",
      parentId: "",
      description: "",
      imageUrl: "",
      destinationUrl: "",
      collectionFeatured: false,
      sortOrder: 0,
      active: true
    }
  });
});

router.post("/categories/new", requireAdmin, upload.any(), adminCsrf.afterMultipart, optimizeUploadedImages, async (req, res) => {
  try {
    const {
      name,
      slug,
      parentId,
      description,
      imageUrl,
      destinationUrl,
      sortOrder
    } = req.body;

    const finalCategoryImageUrl = resolveUploadedOrBody(req, "categoryImageFile", imageUrl);
    const finalSlug = slugify(slug || name || "");

    if (!name || !finalSlug) {
      const categories = await Category.find().sort({ sortOrder: 1, name: 1 }).lean();
      return res.status(400).render("admin/categories/new", {
        categories,
        error: "Nombre y slug son obligatorios.",
        formData: {
          name,
          slug,
          parentId,
          description,
          imageUrl: finalCategoryImageUrl,
          destinationUrl,
          collectionFeatured: toBoolean(req.body.collectionFeatured),
          sortOrder,
          active: toBoolean(req.body.active)
        }
      });
    }

    const exists = await Category.findOne({ slug: finalSlug });
    if (exists) {
      const categories = await Category.find().sort({ sortOrder: 1, name: 1 }).lean();
      return res.status(400).render("admin/categories/new", {
        categories,
        error: "Ya existe una categoría con ese slug.",
        formData: {
          name,
          slug,
          parentId,
          description,
          imageUrl: finalCategoryImageUrl,
          destinationUrl,
          collectionFeatured: toBoolean(req.body.collectionFeatured),
          sortOrder,
          active: toBoolean(req.body.active)
        }
      });
    }

    await Category.create({
      name: String(name).trim(),
      slug: finalSlug,
      parentId: parentId || null,
      description: description || "",
      imageUrl: finalCategoryImageUrl,
      destinationUrl: String(destinationUrl || "").trim(),
      collectionFeatured: toBoolean(req.body.collectionFeatured),
      sortOrder: toNumber(sortOrder, 0),
      active: toBoolean(req.body.active)
    });

    return res.redirect("/admin/categories");
  } catch (error) {
    console.error("❌ Error creando categoría:", error);
    return res.status(500).send("Error interno creando categoría");
  }
});

router.get("/categories/:id/edit", requireAdmin, async (req, res) => {
  const [category, categories] = await Promise.all([
    Category.findById(req.params.id).lean(),
    Category.find().sort({ sortOrder: 1, name: 1 }).lean()
  ]);

  if (!category) {
    return res.status(404).send("Categoría no encontrada");
  }

  res.render("admin/categories/edit", {
    categories,
    error: null,
    category
  });
});

router.post("/categories/:id/edit", requireAdmin, upload.any(), adminCsrf.afterMultipart, optimizeUploadedImages, async (req, res) => {
  try {
    const existingCategory = await Category.findById(req.params.id);

    if (!existingCategory) {
      return res.status(404).send("Categoría no encontrada");
    }

    const {
      name,
      slug,
      parentId,
      description,
      imageUrl,
      destinationUrl,
      sortOrder
    } = req.body;

    const finalCategoryImageUrl = resolveUploadedOrBody(req, "categoryImageFile", imageUrl);
    const finalSlug = slugify(slug || name || "");

    const duplicated = await Category.findOne({
      slug: finalSlug,
      _id: { $ne: existingCategory._id }
    });

    if (duplicated) {
      const categories = await Category.find().sort({ sortOrder: 1, name: 1 }).lean();
      return res.status(400).render("admin/categories/edit", {
        categories,
        error: "Ya existe otra categoría con ese slug.",
        category: {
          ...existingCategory.toObject(),
          name,
          slug,
          parentId,
          description,
          imageUrl: finalCategoryImageUrl,
          destinationUrl,
          collectionFeatured: toBoolean(req.body.collectionFeatured),
          sortOrder,
          active: toBoolean(req.body.active)
        }
      });
    }

    existingCategory.name = String(name || "").trim();
    existingCategory.slug = finalSlug;
    existingCategory.parentId = parentId || null;
    existingCategory.description = description || "";
    existingCategory.imageUrl = finalCategoryImageUrl;
    existingCategory.destinationUrl = String(destinationUrl || "").trim();
    existingCategory.collectionFeatured = toBoolean(req.body.collectionFeatured);
    existingCategory.sortOrder = toNumber(sortOrder, 0);
    existingCategory.active = toBoolean(req.body.active);

    await existingCategory.save();

    return res.redirect("/admin/categories");
  } catch (error) {
    console.error("❌ Error editando categoría:", error);
    return res.status(500).send("Error interno editando categoría");
  }
});

router.post("/categories/:id/delete", requireAdmin, async (req, res) => {
  try {
    await Category.findByIdAndDelete(req.params.id);
    return res.redirect("/admin/categories");
  } catch (error) {
    console.error("❌ Error eliminando categoría:", error);
    return res.status(500).send("Error interno eliminando categoría");
  }
});

/* =========================
   PRODUCTOS
========================= */

router.get("/products", requireAdmin, async (req, res) => {
  const [products, categories] = await Promise.all([
    Product.find().sort({ createdAt: -1 }).lean(),
    Category.find().sort({ sortOrder: 1, name: 1 }).lean()
  ]);

  const categoryMap = Object.fromEntries(categories.map((c) => [String(c._id), c.name]));

  res.render("admin/products/index", {
    products,
    categoryMap,
    saved: req.query.saved === "1",
    created: req.query.created === "1",
    deleted: req.query.deleted === "1",
    archived: req.query.archived === "1"
  });
});

router.get("/products/new", requireAdmin, async (req, res) => {
  const allCategories = await Category.find().sort({ sortOrder: 1, name: 1 }).lean();
  const categories = productCategoryList(allCategories);

  res.render("admin/products/new", {
    categories,
    genderOptions: GENDER_OPTIONS,
    error: null,
    formData: {
      name: "",
      slug: "",
      shortDescription: "",
      description: "",
      categoryId: "",
      categoryIds: [],
      gender: "",
      genders: [],
      tags: "",
      basePrice: 0,
      compareAtPrice: 0,
      mainImageUrl: "",
      videoUrl: "",
      stock: 0,
      featured: false,
      active: true,
      outOfStock: false,
      hasVariants: false,
      hasCustomization: false,
      allowPhotoCustomization: false,
      allowPhotoPerField: false,
      volumeDiscounts: [],
      variants: [],
      customizationFields: [],
      photoCustomizationFields: [],
      fontOptions: [],
      gallery: []
    }
  });
});

router.post("/products/new", requireAdmin, upload.any(), adminCsrf.afterMultipart, optimizeUploadedImages, async (req, res) => {
  try {
    const formData = productFormDataFromBody(req.body, req)
    const allCategories = await Category.find().sort({ sortOrder: 1, name: 1 }).lean();
    const categories = productCategoryList(allCategories);
    const finalSlug = slugify(formData.slug || formData.name || "");

    if (!formData.name || !finalSlug) {
      return res.status(400).render("admin/products/new", {
        categories,
        genderOptions: GENDER_OPTIONS,
        error: "Nombre y slug son obligatorios.",
        formData
      });
    }

    if (
      formData.customizationFields.some((field) => field.priceDeltaMinor === null) ||
      formData.photoCustomizationFields.some((slot) => slot.priceDeltaMinor === null)
    ) {
      return res.status(400).render("admin/products/new", {
        categories,
        genderOptions: GENDER_OPTIONS,
        error: "El costo adicional de cada personalización debe ser un monto no negativo con hasta dos decimales.",
        formData
      });
    }

    const exists = await Product.findOne({ slug: finalSlug });
    if (exists) {
      return res.status(400).render("admin/products/new", {
        categories,
        genderOptions: GENDER_OPTIONS,
        error: "Ya existe un producto con ese slug.",
        formData
      });
    }

    await saveCatalogProduct({
      name: String(formData.name).trim(),
      slug: finalSlug,
      shortDescription: formData.shortDescription || "",
      description: formData.description || "",
      categoryId: formData.categoryId || "",
      categoryIds: formData.categoryIds || [],
      gender: formData.gender || "",
      genders: formData.genders || [],
      tags: normalizeTags(formData.tags),
      basePrice: toNumber(formData.basePrice, 0),
      compareAtPrice: toNumber(formData.compareAtPrice, 0),
      mainImageUrl: formData.mainImageUrl || "",
      videoUrl: formData.videoUrl || "",
      stock: toNumber(formData.stock, 0),
      featured: formData.featured,
      bestSeller: formData.bestSeller,
      isNew: formData.isNew,
      active: formData.active,
      outOfStock: formData.outOfStock,
      hasVariants: formData.hasVariants,
      hasCustomization: formData.hasCustomization,
      customizationInstructions: formData.customizationInstructions,
      allowPhotoCustomization: formData.allowPhotoCustomization,
      allowPhotoPerField: formData.allowPhotoPerField,
      volumeDiscounts: formData.volumeDiscounts,
      variants: formData.variants,
      customizationFields: formData.customizationFields,
      photoCustomizationFields: formData.photoCustomizationFields,
      fontOptions: formData.fontOptions,
      gallery: formData.gallery
    }, req.session.adminId);

    return res.redirect("/admin/products?created=1");
  } catch (error) {
    console.error("❌ Error creando producto:", error);
    return res.status(500).send("Error interno creando producto");
  }
});

function productAdvancedConfig(product) {
  const config = product?.advancedConfig && typeof product.advancedConfig === "object"
    ? product.advancedConfig
    : {};
  return {
    ...config,
    engravingPreviewEnabled: Boolean(config.engravingPreviewEnabled),
    customizationUploadEnabled: Boolean(config.customizationUploadEnabled),
    customizationUploadRequired: Boolean(config.customizationUploadRequired),
    customizationUploadLabel: config.customizationUploadLabel || "Añadir fotografía",
    customizationUploadMaxSizeMB: Number(config.customizationUploadMaxSizeMB) || 20,
    customizationUploadHelp: config.customizationUploadHelp || "",
    choiceGroups: Array.isArray(config.choiceGroups) ? config.choiceGroups : [],
    customizationFields: Array.isArray(config.customizationFields) ? config.customizationFields : [],
    fontOptions: normalizeFontOptions(config.fontOptions, { includeInactive: true }),
    gallery: Array.isArray(config.gallery) ? config.gallery : []
  };
}

router.get("/products/:id/personalization", requireAdmin, async (req, res) => {
  const product = await Product.findById(req.params.id).lean();
  if (!product) return res.status(404).send("Producto no encontrado");

  return res.render("admin/products/personalization", {
    product,
    advancedConfig: productAdvancedConfig(product),
    saved: req.query.saved === "1",
    error: null
  });
});

router.post("/products/:id/personalization", requireAdmin, async (req, res) => {
  const product = await Product.findById(req.params.id);
  if (!product) return res.status(404).send("Producto no encontrado");

  let advancedConfig;
  try {
    advancedConfig = JSON.parse(String(req.body.advancedConfigJson || "{}"));
    if (!advancedConfig || typeof advancedConfig !== "object" || Array.isArray(advancedConfig)) {
      throw new Error("La configuración debe ser un objeto JSON.");
    }
  } catch {
    return res.status(400).render("admin/products/personalization", {
      product,
      advancedConfig: productAdvancedConfig(product),
      saved: false,
      error: "No se pudo leer la configuración. Revisa los campos e inténtalo de nuevo."
    });
  }

  product.advancedConfig = advancedConfig;
  await product.save();
  return res.redirect(`/admin/products/${encodeURIComponent(product._id)}/personalization?saved=1`);
});

router.get("/products/:id/edit", requireAdmin, async (req, res) => {
  const [product, categories] = await Promise.all([
    Product.findById(req.params.id).lean(),
    Category.find().sort({ sortOrder: 1, name: 1 }).lean()
  ]);

  const productCategories = productCategoryList(categories);

  if (!product) {
    return res.status(404).send("Producto no encontrado");
  }

  res.render("admin/products/edit", {
    categories: productCategories,
    genderOptions: GENDER_OPTIONS,
    error: null,
    formData: {
      ...product,
      categoryIds: Array.isArray(product.categoryIds) && product.categoryIds.length
        ? product.categoryIds.map(String)
        : (product.categoryId ? [String(product.categoryId)] : []),
      genders: Array.isArray(product.genders) && product.genders.length
        ? product.genders.map((g) => normalizeGender(g)).filter(Boolean)
        : (product.gender ? [normalizeGender(product.gender)].filter(Boolean) : []),
      tags: Array.isArray(product.tags) ? product.tags.join(", ") : "",
      volumeDiscounts: normalizeVolumeDiscounts(product.volumeDiscounts),
      variants: product.variants || [],
      customizationFields: product.customizationFields || [],
      photoCustomizationFields: product.photoCustomizationFields || [],
      fontOptions: normalizeFontOptions(product.fontOptions, { includeInactive: true }),
      gallery: product.gallery || []
    }
  });
});

router.post("/products/:id/edit", requireAdmin, upload.any(), adminCsrf.afterMultipart, optimizeUploadedImages, async (req, res) => {
  try {
    const existingProduct = await Product.findById(req.params.id);
    const allCategories = await Category.find().sort({ sortOrder: 1, name: 1 }).lean();
    const categories = productCategoryList(allCategories);

    if (!existingProduct) {
      return res.status(404).send("Producto no encontrado");
    }

    const formData = productFormDataFromBody(req.body, req)
    const finalSlug = slugify(formData.slug || formData.name || "");

    if (
      formData.customizationFields.some((field) => field.priceDeltaMinor === null) ||
      formData.photoCustomizationFields.some((slot) => slot.priceDeltaMinor === null)
    ) {
      return res.status(400).render("admin/products/edit", {
        categories,
        genderOptions: GENDER_OPTIONS,
        error: "El costo adicional de cada personalización debe ser un monto no negativo con hasta dos decimales.",
        formData: { ...formData, _id: existingProduct._id }
      });
    }

    const duplicated = await Product.findOne({
      slug: finalSlug,
      _id: { $ne: existingProduct._id }
    });

    if (duplicated) {
      return res.status(400).render("admin/products/edit", {
        categories,
        genderOptions: GENDER_OPTIONS,
        error: "Ya existe otro producto con ese slug.",
        formData: {
          ...formData,
          _id: existingProduct._id
        }
      });
    }

    existingProduct.name = String(formData.name || "").trim();
    existingProduct.slug = finalSlug;
    existingProduct.shortDescription = formData.shortDescription || "";
    existingProduct.description = formData.description || "";
    existingProduct.categoryId = formData.categoryId || "";
    existingProduct.categoryIds = formData.categoryIds || [];
    existingProduct.gender = formData.gender || "";
    existingProduct.genders = formData.genders || [];
    existingProduct.tags = normalizeTags(formData.tags);
    existingProduct.basePrice = toNumber(formData.basePrice, 0);
    existingProduct.compareAtPrice = toNumber(formData.compareAtPrice, 0);
    existingProduct.mainImageUrl = formData.mainImageUrl || "";
    existingProduct.videoUrl = formData.videoUrl || "";
    existingProduct.stock = toNumber(formData.stock, 0);
    existingProduct.featured = formData.featured;
    existingProduct.bestSeller = formData.bestSeller;
    existingProduct.isNew = formData.isNew;
    existingProduct.active = formData.active;
    existingProduct.outOfStock = formData.outOfStock;
    existingProduct.hasVariants = formData.hasVariants;
    existingProduct.hasCustomization = formData.hasCustomization;
    existingProduct.customizationInstructions = formData.customizationInstructions;
    existingProduct.allowPhotoCustomization = formData.allowPhotoCustomization;
    existingProduct.allowPhotoPerField = formData.allowPhotoPerField;
    existingProduct.volumeDiscounts = formData.volumeDiscounts;
    existingProduct.variants = formData.variants;
    existingProduct.customizationFields = formData.customizationFields;
    existingProduct.photoCustomizationFields = formData.photoCustomizationFields;
    existingProduct.fontOptions = formData.fontOptions;
    existingProduct.gallery = formData.gallery;

    await saveCatalogProduct(existingProduct, req.session.adminId);

    return res.redirect("/admin/products?saved=1");
  } catch (error) {
    console.error("❌ Error editando producto:", error);
    return res.status(500).send("Error interno editando producto");
  }
});

router.post("/products/:id/delete", requireAdmin, async (req, res) => {
  try {
    const permanent = String(req.body?.mode || "").trim().toLowerCase() === "permanent";
    const result = await removeCatalogProduct(req.params.id, { permanent });
    if (result === "missing") return res.status(404).send("Producto no encontrado");
    return res.redirect(result === "archived" ? "/admin/products?archived=1" : "/admin/products?deleted=1");
  } catch (error) {
    console.error("❌ Error eliminando producto:", error);
    return res.status(500).send("Error interno eliminando producto");
  }
});

/* =========================
   PEDIDOS
========================= */

router.get("/orders", requireAdmin, async (req, res) => {
  const orders = await Order.find().sort({ createdAt: -1 }).lean();
  const productIds = [
    ...new Set(
      (orders || [])
        .flatMap((order) => (Array.isArray(order.items) ? order.items : []).map((item) => item.productId))
        .filter(Boolean)
    )
  ];
  const products = productIds.length
    ? await Product.find({ _id: { $in: productIds } }).select("mainImageUrl variants").lean()
    : [];
  const productImageMap = Object.fromEntries(
    products.map((product) => [String(product._id), String(product.mainImageUrl || "").trim()])
  );

  res.render("admin/orders/index", {
    orders,
    productImageMap,
    saved: req.query.saved === "1"
  });
});

router.get("/orders/:id/invoice.pdf", requireAdmin, async (req, res) => {
  try {
    const order = await Order.findById(req.params.id).lean();
    if (!order) {
      return res.status(404).send("Pedido no encontrado.");
    }
    const siteSettings = await SiteSettings.findOne().lean();
    let paymentMethod = "";
    try {
      const [payRows] = await pool.execute(
        "SELECT method FROM order_payments WHERE order_id = ? ORDER BY recorded_at DESC LIMIT 1",
        [order._id]
      );
      if (payRows && payRows[0] && payRows[0].method) {
        paymentMethod = String(payRows[0].method);
      }
    } catch (_err) {
      // Sin registro de pago previo; el generador usa el fallback correspondiente.
    }
    const pdfBuffer = await buildOrderInvoicePdfBuffer(order, {
      siteSettings: siteSettings || {},
      paymentMethod
    });
    const invoiceNo = formatInvoiceNumber(order);
    const isDownload = String(req.query.download || "") === "1";
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `${isDownload ? "attachment" : "inline"}; filename="factura-gaton-do-${invoiceNo}.pdf"`
    );
    res.setHeader("Cache-Control", "no-store");
    return res.send(pdfBuffer);
  } catch (err) {
    console.error("Error generando factura PDF:", err);
    return res.status(500).send("No se pudo generar la factura PDF.");
  }
});

/* =========================
   FACTURAS
========================= */

function roundInvoiceMoney(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100) / 100;
}

function toInvoiceDateIso(value) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    return value.trim();
  }
  const d = value ? new Date(value) : new Date();
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Santo_Domingo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(d);
  const y = parts.find((p) => p.type === "year")?.value || "";
  const m = parts.find((p) => p.type === "month")?.value || "";
  const day = parts.find((p) => p.type === "day")?.value || "";
  return y && m && day ? `${y}-${m}-${day}` : "";
}

router.get("/invoices", requireAdmin, async (req, res) => {
  const [orders, siteSettings] = await Promise.all([
    Order.find().sort({ createdAt: -1 }).lean(),
    SiteSettings.findOne().lean()
  ]);

  const paymentByOrder = {};
  try {
    const [payRows] = await pool.execute(
      "SELECT order_id, method FROM order_payments ORDER BY recorded_at DESC"
    );
    for (const row of payRows || []) {
      const oid = String(row.order_id || "");
      if (oid && !paymentByOrder[oid] && row.method) {
        paymentByOrder[oid] = String(row.method);
      }
    }
  } catch (_err) {
    // Sin tabla o pagos previos
  }

  const invoiceConfig = normalizeInvoiceConfig(siteSettings || {});
  const invoiceRows = (orders || []).map((order) => {
    const loc = extractCustomerLocation(order);
    return {
      ...order,
      invoiceNumber: formatInvoiceNumber(order),
      invoiceDateFormatted: formatInvoiceDate(order.invoiceDate || order.createdAt),
      resolvedPaymentMethod: formatPaymentMethodLabel(
        String(order.paymentMethod || "").trim() || paymentByOrder[String(order._id)] || "",
        invoiceConfig.defaultPaymentMethod
      ),
      resolvedAddress: loc.address,
      resolvedCity: loc.city
    };
  });

  res.render("admin/invoices/index", {
    orders: invoiceRows,
    invoiceConfig,
    saved: req.query.saved === "1",
    configSaved: req.query.configSaved === "1",
    canEdit: (res.locals.adminPermissions || []).includes("orders.edit")
  });
});

router.post("/invoices/settings", requireAdmin, async (req, res) => {
  try {
    let settings = await SiteSettings.findOne();
    if (!settings) {
      settings = new SiteSettings({});
    }
    const current = normalizeInvoiceConfig(settings);
    const nextWebsite = String(req.body.footerWebsite || "")
      .trim()
      .replace(/^https?:\/\//i, "")
      .replace(/\/+$/, "")
      .slice(0, 120);

    settings.invoiceConfig = {
      brandTitle: String(req.body.brandTitle || "").trim().slice(0, 60) || current.brandTitle,
      contactPhone: String(req.body.contactPhone || "").trim().slice(0, 40) || current.contactPhone,
      defaultPaymentMethod: String(req.body.defaultPaymentMethod || "").trim().slice(0, 60) || current.defaultPaymentMethod,
      warrantyTitle: String(req.body.warrantyTitle || "").trim().slice(0, 80) || current.warrantyTitle,
      warrantyText: String(req.body.warrantyText || "").trim().slice(0, 220) || current.warrantyText,
      warrantyLinkLabel: String(req.body.warrantyLinkLabel || "").trim().slice(0, 100) || current.warrantyLinkLabel,
      warrantyLinkUrl: safePublicUrl(req.body.warrantyLinkUrl, {
        allowRelative: false,
        fallback: current.warrantyLinkUrl
      }),
      footerTagline: String(req.body.footerTagline || "").trim().slice(0, 100) || current.footerTagline,
      footerWebsite: nextWebsite || current.footerWebsite
    };
    await settings.save();
    return res.redirect("/admin/invoices?configSaved=1");
  } catch (err) {
    console.error("Error guardando configuración de factura:", err);
    return res.status(500).send("No se pudo guardar la configuración de factura.");
  }
});

router.get("/invoices/preview-sample.pdf", requireAdmin, async (_req, res) => {
  try {
    const siteSettings = await SiteSettings.findOne().lean();
    const sampleOrder = buildSampleInvoiceOrder();
    const pdfBuffer = await buildOrderInvoicePdfBuffer(sampleOrder, {
      siteSettings: siteSettings || {}
    });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", 'inline; filename="factura-muestra-gaton-do.pdf"');
    res.setHeader("Cache-Control", "no-store");
    return res.send(pdfBuffer);
  } catch (err) {
    console.error("Error generando factura de muestra:", err);
    return res.status(500).send("No se pudo generar la factura de muestra.");
  }
});

function buildInvoiceInventoryOptions(products = []) {
  const options = [];
  for (const product of products || []) {
    if (!product || product.isActive === false) continue;
    const productId = String(product._id || "");
    const productName = String(product.name || "").trim();
    if (!productName) continue;
    const baseCompare = Number(product.compareAtPrice || 0);

    if (product.hasVariants && Array.isArray(product.variants) && product.variants.length) {
      product.variants.forEach((v, vIdx) => {
        const stock = Number(v?.stock || 0);
        if (!v || v.outOfStock || stock <= 0) return;
        const vPrice = Number(v.price ?? product.basePrice ?? 0);
        const vCompare = Number(v.compareAtPrice || 0) > 0 ? Number(v.compareAtPrice) : baseCompare;
        const resolved = resolveEffectivePricing(vPrice, vCompare);
        const specs = [v.label, v.optionValue].filter(Boolean).join(" · ") || String(v.sku || "").trim();
        const priceLabel = resolved.salePrice.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        options.push({
          key: `${productId}::${vIdx}`,
          productId,
          productName,
          specs,
          unitPrice: resolved.salePrice,
          stock,
          label: `${productName}${specs ? " — " + specs : ""} (Stock: ${stock}) · RD$ ${priceLabel}`
        });
      });
    } else {
      const stock = Number(product.stock || 0);
      if (product.outOfStock || stock <= 0) continue;
      const resolved = resolveEffectivePricing(product.basePrice, baseCompare);
      const priceLabel = resolved.salePrice.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      options.push({
        key: `${productId}::base`,
        productId,
        productName,
        specs: "",
        unitPrice: resolved.salePrice,
        stock,
        label: `${productName} (Stock: ${stock}) · RD$ ${priceLabel}`
      });
    }
  }
  return options;
}

router.get("/invoices/:id/edit", requireAdmin, async (req, res) => {
  const order = await Order.findById(req.params.id).lean();
  if (!order) {
    return res.status(404).send("Factura / pedido no encontrado.");
  }
  const [siteSettings, activeProducts] = await Promise.all([
    SiteSettings.findOne().lean(),
    Product.find({ isActive: true }).sort({ name: 1 }).lean()
  ]);
  const invoiceConfig = normalizeInvoiceConfig(siteSettings || {});
  const inventoryOptions = buildInvoiceInventoryOptions(activeProducts);

  let latestPayment = "";
  try {
    const [payRows] = await pool.execute(
      "SELECT method FROM order_payments WHERE order_id = ? ORDER BY recorded_at DESC LIMIT 1",
      [order._id]
    );
    if (payRows && payRows[0] && payRows[0].method) {
      latestPayment = String(payRows[0].method);
    }
  } catch (_err) {
    // Sin registro previo
  }

  const loc = extractCustomerLocation(order);
  const items = (Array.isArray(order.items) ? order.items : []).map((item) => ({
    ...item,
    invoiceSpecs: buildItemSpecifications(item),
    quantity: Math.max(1, Number(item.quantity || 1)),
    unitPrice: roundInvoiceMoney(item.unitPrice),
    lineTotal: roundInvoiceMoney(item.lineTotal)
  }));

  const invoiceForm = {
    invoiceNumber: formatInvoiceNumber(order),
    invoiceDateIso: toInvoiceDateIso(order.invoiceDate || order.createdAt),
    customerName: String(order.customerName || ""),
    phone: String(order.phone || ""),
    customerAddress: loc.address,
    customerCity: loc.city,
    paymentMethod: formatPaymentMethodLabel(
      String(order.paymentMethod || "").trim() || latestPayment || "",
      invoiceConfig.defaultPaymentMethod
    ),
    shippingMethod: String(order.shippingMethod || ""),
    shippingCost: roundInvoiceMoney(order.shippingCost),
    discountTotal: roundInvoiceMoney(order.discountTotal),
    items
  };

  return res.render("admin/invoices/edit", {
    order,
    invoiceForm,
    inventoryOptions,
    saved: req.query.saved === "1"
  });
});

router.post("/invoices/:id/edit", requireAdmin, async (req, res) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) {
      return res.status(404).send("Factura / pedido no encontrado.");
    }

    const invoiceDateRaw = String(req.body.invoiceDate || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(invoiceDateRaw)) {
      order.invoiceDate = invoiceDateRaw;
    }

    order.customerName = String(req.body.customerName || "").trim().slice(0, 140) || order.customerName;
    order.phone = String(req.body.phone || "").trim().slice(0, 40);
    order.customerAddress = String(req.body.customerAddress || "").trim().slice(0, 260);
    order.customerCity = String(req.body.customerCity || "").trim().slice(0, 120);
    if (order.customerAddress && !String(order.notes || "").trim()) {
      order.notes = order.customerAddress;
    }

    const rawPaymentSelect = String(req.body.paymentMethodSelect || "").trim();
    const rawPaymentCustom = String(req.body.paymentMethodCustom || "").trim();
    const rawPaymentLegacy = String(req.body.paymentMethod || "").trim();
    const chosenPayment = rawPaymentSelect === "__custom__"
      ? rawPaymentCustom
      : (rawPaymentSelect || rawPaymentLegacy);
    order.paymentMethod = formatPaymentMethodLabel(chosenPayment, "A coordinar").slice(0, 80);

    order.shippingMethod = String(req.body.shippingMethod || "").trim().slice(0, 120) || order.shippingMethod;

    const shippingCost = roundInvoiceMoney(req.body.shippingCost);
    let discountTotal = roundInvoiceMoney(req.body.discountTotal);

    const toArr = (v) => (Array.isArray(v) ? v : (v !== undefined ? [v] : []));
    const sourceIdxs = toArr(req.body.itemSourceIdx);
    const productIds = toArr(req.body.itemProductId);
    const names = toArr(req.body.itemName);
    const specsList = toArr(req.body.itemSpecs);
    const qtys = toArr(req.body.itemQty);
    const unitPrices = toArr(req.body.itemUnitPrice);

    const currentItems = Array.isArray(order.items) ? order.items : [];
    const updatedItems = [];

    for (let idx = 0; idx < names.length; idx += 1) {
      const nextName = String(names[idx] ?? "").trim().slice(0, 160);
      if (!nextName) continue;
      const rawSrc = String(sourceIdxs[idx] ?? "").trim();
      const srcIdx = rawSrc !== "" && /^\d+$/.test(rawSrc) ? Number(rawSrc) : -1;
      const baseItem = srcIdx >= 0 && currentItems[srcIdx] ? currentItems[srcIdx] : {};
      const nextSpecs = String(specsList[idx] ?? "").trim().slice(0, 320);
      const parsedQty = Math.max(1, Math.round(Number(qtys[idx] ?? baseItem.quantity ?? 1) || 1));
      const nextUnitPrice = roundInvoiceMoney(unitPrices[idx] ?? baseItem.unitPrice);
      const nextLineTotal = roundInvoiceMoney(parsedQty * nextUnitPrice);
      const prodId = String(productIds[idx] ?? baseItem.productId ?? "").trim();

      updatedItems.push({
        ...baseItem,
        ...(prodId ? { productId: prodId } : {}),
        productName: nextName,
        invoiceSpecs: nextSpecs,
        ...(srcIdx < 0 ? { variantOptionValue: nextSpecs } : {}),
        quantity: parsedQty,
        unitPrice: nextUnitPrice,
        lineTotal: nextLineTotal
      });
    }

    if (updatedItems.length === 0) {
      return res.redirect(`/admin/invoices/${order._id}/edit`);
    }

    const grossSubtotal = roundInvoiceMoney(
      updatedItems.reduce((sum, item) => sum + Number(item.lineTotal || 0), 0)
    );
    if (discountTotal > grossSubtotal) {
      discountTotal = grossSubtotal;
    }
    const subtotal = roundInvoiceMoney(grossSubtotal - discountTotal);
    const total = roundInvoiceMoney(subtotal + shippingCost);

    order.items = updatedItems;
    order.grossSubtotal = grossSubtotal;
    order.discountTotal = discountTotal;
    order.subtotal = subtotal;
    order.shippingCost = shippingCost;
    order.total = total;

    await order.save();
    return res.redirect(`/admin/invoices/${order._id}/edit?saved=1`);
  } catch (err) {
    console.error("Error guardando cambios de factura:", err);
    return res.status(500).send("No se pudieron guardar los cambios de la factura.");
  }
});

router.get("/orders/:id", requireAdmin, async (req, res) => {
  return res.redirect("/admin/orders");
});

router.post("/orders/:id/status", requireAdmin, async (req, res) => {
  try {
    const order = await Order.findById(req.params.id);

    if (!order) {
      return res.status(404).send("Pedido no encontrado");
    }

    const allowedStatuses = ["pending", "confirmed", "processing", "completed", "cancelled"];
    const newStatus = String(req.body.status || "").trim();

    if (!allowedStatuses.includes(newStatus)) {
      return res.redirect(`/admin/orders`);
    }

    order.status = newStatus;
    await order.save();

    return res.redirect(`/admin/orders?saved=1`);
  } catch (error) {
    console.error("❌ Error actualizando estado del pedido:", error);
    return res.status(500).send("Error interno actualizando pedido");
  }
});

/* =========================
   RESEÑAS
========================= */

router.get("/reviews", requireAdmin, async (req, res) => {
  const reviews = await Review.find().sort({ createdAt: -1 }).lean();
  const productIds = [...new Set((reviews || []).map((review) => review.productId).filter(Boolean))];
  const products = productIds.length
    ? await Product.find({ _id: { $in: productIds } }).select("name slug mainImageUrl").lean()
    : [];
  const productMap = Object.fromEntries(products.map((product) => [String(product._id), product]));

  res.render("admin/reviews/index", {
    reviews,
    productMap,
    action: String(req.query.action || "")
  });
});

router.post("/reviews/:id/approve", requireAdmin, async (req, res) => {
  try {
    await Review.findByIdAndUpdate(req.params.id, {
      approved: true,
      visible: true
    });

    return res.redirect("/admin/reviews?action=approved");
  } catch (error) {
    console.error("❌ Error aprobando reseña:", error);
    return res.status(500).send("Error interno aprobando reseña");
  }
});

router.post("/reviews/:id/toggle-visible", requireAdmin, async (req, res) => {
  try {
    const review = await Review.findById(req.params.id);

    if (!review) {
      return res.status(404).send("Reseña no encontrada");
    }

    review.visible = !review.visible;
    await review.save();

    return res.redirect("/admin/reviews?action=toggled");
  } catch (error) {
    console.error("❌ Error cambiando visibilidad de reseña:", error);
    return res.status(500).send("Error interno cambiando visibilidad");
  }
});

router.post("/reviews/:id/delete", requireAdmin, async (req, res) => {
  try {
    await Review.findByIdAndDelete(req.params.id);
    return res.redirect("/admin/reviews?action=deleted");
  } catch (error) {
    console.error("❌ Error eliminando reseña:", error);
    return res.status(500).send("Error interno eliminando reseña");
  }
});

/* =========================
   SETTINGS DEL SITIO
========================= */

router.get("/settings", requireAdmin, async (req, res) => {
  const siteSettings = await SiteSettings.findOne().lean();

  res.render("admin/settings/edit", {
    error: null,
    success: req.query.saved === "1",
    formData: settingsFormDataFromSettings(siteSettings || {})
  });
});

router.post("/settings", requireAdmin, upload.any(), adminCsrf.afterMultipart, optimizeUploadedImages, async (req, res) => {
  try {
    const formData = settingsFormDataFromBody(req.body, req);
    if (req.body.faqPresent && (formData.faqItems.length > 30 || formData.faqItems.some(item => !item.question || !item.answer))) {
      return res.status(400).render("admin/settings/edit", {
        error: "Cada pregunta frecuente necesita una pregunta y una respuesta. Se permiten hasta 30.",
        success: false,
        formData
      });
    }
    if (req.body.seasonMode !== undefined) {
      const text = (value, max) => String(value || "").trim().slice(0, max);
      const seasonBanner = {
        mode: text(req.body.seasonMode, 12),
        date: text(req.body.seasonDate, 10),
        title: text(req.body.seasonTitle, 100),
        eyebrow: text(req.body.seasonEyebrow, 100),
        message: text(req.body.seasonMessage, 300),
        buttonText: text(req.body.seasonButtonText, 60),
        buttonUrl: text(req.body.seasonButtonUrl, 500)
      };
      formData.seasonBanner = seasonBanner;
      const parsedDate = new Date(`${seasonBanner.date}T00:00:00Z`);
      const validDate = /^\d{4}-\d{2}-\d{2}$/.test(seasonBanner.date)
        && Number.isFinite(parsedDate.getTime()) && parsedDate.toISOString().slice(0, 10) === seasonBanner.date;
      if (!["automatic", "custom", "hidden"].includes(seasonBanner.mode)
        || (seasonBanner.mode === "custom" && (!seasonBanner.title || !validDate))
        || (seasonBanner.buttonUrl && !safePublicUrl(seasonBanner.buttonUrl))) {
        return res.status(400).render("admin/settings/edit", {
          error: "Revisa la fecha especial: la programación personalizada requiere nombre y fecha válida. El enlace debe ser una URL web o una ruta de la tienda.",
          success: false,
          formData
        });
      }
    }

    let siteSettings = await SiteSettings.findOne();

    if (!siteSettings) {
      siteSettings = new SiteSettings();
    }

    siteSettings.brandName = formData.brandName;
    if (req.body.faqPresent) siteSettings.faqItems = formData.faqItems;
    siteSettings.slogan = formData.slogan;
    siteSettings.collectionLinkText = formData.collectionLinkText;
    siteSettings.fragranceButtonText = formData.fragranceButtonText;
    siteSettings.fragranceButtonUrl = formData.fragranceButtonUrl;
    siteSettings.filterLabel = formData.filterLabel;
    siteSettings.clearLabel = formData.clearLabel;
    siteSettings.searchHint = formData.searchHint;
    siteSettings.heroLogoUrl = formData.heroLogoUrl;
    siteSettings.footerLogoUrl = formData.footerLogoUrl;
    siteSettings.topbarText = formData.topbarText;
    if (formData.seasonBanner) siteSettings.seasonBanner = formData.seasonBanner;
    siteSettings.email = formData.email;
    siteSettings.whatsapp = formData.whatsapp;
    siteSettings.phone = formData.phone;
    siteSettings.instagram = formData.instagram;
    siteSettings.tiktok = formData.tiktok;
    siteSettings.facebook = formData.facebook;
    siteSettings.aboutTitle = formData.aboutTitle;
    siteSettings.aboutSubtitle = formData.aboutSubtitle;
    siteSettings.aboutText = formData.aboutText;
    siteSettings.aboutImageUrl = formData.aboutImageUrl;
    siteSettings.storyButtonText = formData.storyButtonText;
    siteSettings.storyButtonUrl = formData.storyButtonUrl;
    siteSettings.heroTitle = formData.heroTitle;
    siteSettings.heroSubtitle = formData.heroSubtitle;
    siteSettings.heroImageUrl = formData.heroImageUrl;
    siteSettings.heroVideoUrl = formData.heroVideoUrl;
    siteSettings.heroMediaOverText = formData.heroMediaOverText;
    siteSettings.heroButtonText = formData.heroButtonText;
    siteSettings.heroButtonUrl = formData.heroButtonUrl;
    siteSettings.heroSecondaryButtonText = formData.heroSecondaryButtonText;
    siteSettings.heroSecondaryButtonUrl = formData.heroSecondaryButtonUrl;
    siteSettings.marqueeText = formData.marqueeText;
    siteSettings.collectionsEyebrow = formData.collectionsEyebrow;
    siteSettings.collectionsTitle = formData.collectionsTitle;
    siteSettings.discoverTitle = formData.discoverTitle;
    siteSettings.discoverText = formData.discoverText;
    siteSettings.catalogEyebrow = formData.catalogEyebrow;
    siteSettings.catalogTitle = formData.catalogTitle;
    siteSettings.catalogText = formData.catalogText;
    siteSettings.fragranceEyebrow = formData.fragranceEyebrow;
    siteSettings.fragranceTitle = formData.fragranceTitle;
    siteSettings.fragranceText = formData.fragranceText;
    siteSettings.stepsEyebrow = formData.stepsEyebrow;
    siteSettings.stepsTitle = formData.stepsTitle;
    siteSettings.steps = formData.steps;
    siteSettings.testimonialsEyebrow = formData.testimonialsEyebrow;
    siteSettings.testimonialsTitle = formData.testimonialsTitle;
    siteSettings.contactEyebrow = formData.contactEyebrow;
    siteSettings.contactTitle = formData.contactTitle;
    siteSettings.contactText = formData.contactText;
    siteSettings.instagramHandle = formData.instagramHandle;
    siteSettings.locationText = formData.locationText;
    siteSettings.shippingText = formData.shippingText;
    siteSettings.personalizedTitle = formData.personalizedTitle;
    siteSettings.personalizedText = formData.personalizedText;
    siteSettings.personalizedButtonText = formData.personalizedButtonText;
    siteSettings.personalizedButtonUrl = formData.personalizedButtonUrl;
    siteSettings.personalizedVisuals = formData.personalizedVisuals;
    siteSettings.logoUrl = formData.logoUrl;
    siteSettings.primaryFont = formData.primaryFont;
    siteSettings.secondaryFont = formData.secondaryFont;
    siteSettings.shippingOptions = formData.shippingOptions;
    siteSettings.defaultFonts = formData.defaultFonts;

    await siteSettings.save();

    return res.redirect("/admin/settings?saved=1");
  } catch (error) {
    console.error("❌ Error guardando settings:", error);

    return res.status(500).render("admin/settings/edit", {
      error: "No se pudo guardar la configuración.",
      success: false,
      formData: settingsFormDataFromBody(req.body, req)
    });
  }
});

router.use(requireAdmin, require("./admin-tools"));
router.use(requireAdmin, require("./admin-access"));

router.buildCustomizationFieldsFromBody = buildCustomizationFieldsFromBody;
router.buildPhotoCustomizationFieldsFromBody = buildPhotoCustomizationFieldsFromBody;
router.buildFontOptionsFromBody = buildFontOptionsFromBody;
router.buildVolumeDiscountsFromBody = buildVolumeDiscountsFromBody;
module.exports = router;
