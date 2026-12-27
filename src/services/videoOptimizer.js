const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");

const IMAGE_UPLOAD_MAX_SIZE_MB = 25;
const VIDEO_UPLOAD_MAX_SIZE_MB = 95;
const VIDEO_MIME_TYPES = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime"
]);

function resolveFfmpegBin(customBin = "") {
  if (customBin) return customBin;
  if (process.env.FFMPEG_BIN) return process.env.FFMPEG_BIN;
  try {
    const staticBin = require("ffmpeg-static");
    if (staticBin) return staticBin;
  } catch (_err) {
    // Fallback al binario del sistema si ffmpeg-static no está instalado
  }
  return "ffmpeg";
}

function isOptimizableVideoMime(mimeType = "") {
  return VIDEO_MIME_TYPES.has(String(mimeType || "").trim().toLowerCase());
}

function buildFfmpegArgs(inputPath, outputPath) {
  return [
    "-y",
    "-hide_banner",
    "-loglevel", "error",
    "-i", inputPath,
    "-map", "0:v:0",
    "-map", "0:a:0?",
    // Keep aspect ratio and orientation; downscale 4K to Full HD (max 1920px on longest side) with even dimensions
    "-vf", "scale='if(gte(iw,ih),min(1920,iw),-2)':'if(gte(iw,ih),-2,min(1920,ih))'",
    "-c:v", "libx264",
    "-profile:v", "main",
    "-level", "4.1",
    "-preset", "veryfast",
    "-crf", "24",
    "-maxrate", "3500k",
    "-bufsize", "7000k",
    "-pix_fmt", "yuv420p",
    "-r", "30",
    "-movflags", "+faststart",
    "-c:a", "aac",
    "-b:a", "128k",
    "-ac", "2",
    "-threads", "2",
    outputPath
  ];
}

function runFfmpeg(args, { ffmpegBin, timeoutMs = 120_000 } = {}) {
  const bin = resolveFfmpegBin(ffmpegBin);
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (error) => {
      if (error) return reject(error);
      return resolve();
    });
  });
}

function parseFfmpegStreamInfo(stderr = "") {
  const lines = String(stderr || "").split(/\r?\n/);
  const videoLine = lines.find((line) => /Stream\s+#\d+:\d+.*:\s*Video:/i.test(line));
  if (!videoLine) {
    return { codec: "", pixFmt: "" };
  }
  const videoPart = videoLine.split(/Video:\s*/i)[1] || "";
  const codecMatch = videoPart.match(/^([a-zA-Z0-9_-]+)/);
  const codec = codecMatch ? codecMatch[1].toLowerCase() : "";

  const tokens = videoPart.split(",").map((part) => part.trim());
  let pixFmt = "";
  for (let i = 1; i < tokens.length; i += 1) {
    const token = tokens[i];
    const pixMatch = token.match(/^([a-z0-9_]+)(?:\(|$)/i);
    if (pixMatch && /^(yuv|rgb|gbr|gray|nv12|nv21|p010|pal8)/i.test(pixMatch[1])) {
      pixFmt = pixMatch[1].toLowerCase();
      break;
    }
  }
  return { codec, pixFmt };
}

async function hasQuickTimeFtypHeader(filePath) {
  let handle;
  try {
    handle = await fs.promises.open(filePath, "r");
    const buffer = Buffer.alloc(64);
    const { bytesRead } = await handle.read(buffer, 0, 64, 0);
    const header = buffer.subarray(0, bytesRead).toString("latin1");
    return header.includes("ftypqt");
  } catch (_err) {
    return false;
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
}

async function inspectVideoCompatibility(filePath, { ffmpegBin, mimeType = "" } = {}) {
  const ext = path.extname(filePath).toLowerCase();
  const normalizedMime = String(mimeType || "").trim().toLowerCase();
  const isMp4Ext = ext === ".mp4";
  const isMp4Mime = !normalizedMime || normalizedMime === "video/mp4";
  const hasQuickTimeBrand = await hasQuickTimeFtypHeader(filePath);
  const bin = resolveFfmpegBin(ffmpegBin);

  const probe = await new Promise((resolve) => {
    execFile(bin, ["-hide_banner", "-i", filePath], { timeout: 20_000, maxBuffer: 4 * 1024 * 1024 }, (error, _stdout, stderr) => {
      if (error && error.code === "ENOENT") {
        return resolve({ probeFailed: true, codec: "", pixFmt: "" });
      }
      const info = parseFfmpegStreamInfo(stderr || "");
      if (!info.codec) {
        return resolve({ probeFailed: true, codec: "", pixFmt: "" });
      }
      return resolve({ probeFailed: false, codec: info.codec, pixFmt: info.pixFmt });
    });
  });

  if (probe.probeFailed) {
    return {
      compatible: false,
      codec: probe.codec,
      pixFmt: probe.pixFmt,
      probeFailed: true
    };
  }

  const isH264 = probe.codec === "h264";
  const is8BitYuv420 = probe.pixFmt === "yuv420p" || probe.pixFmt === "yuvj420p";
  const compatible = isMp4Ext && isMp4Mime && !hasQuickTimeBrand && isH264 && is8BitYuv420;

  return {
    compatible,
    codec: probe.codec,
    pixFmt: probe.pixFmt,
    probeFailed: false
  };
}

async function optimizeUploadedVideo(filePath, {
  mimeType = "",
  ffmpegBin,
  timeoutMs = 120_000,
  runner = runFfmpeg,
  compatibilityChecker = inspectVideoCompatibility
} = {}) {
  const resolvedBin = resolveFfmpegBin(ffmpegBin);
  const originalStat = await fs.promises.stat(filePath);
  const originalSize = originalStat.size;
  const parsed = path.parse(filePath);
  const originalExt = parsed.ext.toLowerCase();
  const tempOutputPath = path.join(parsed.dir, `${parsed.name}.opt.mp4`);
  const targetMp4Path = path.join(parsed.dir, `${parsed.name}.mp4`);

  const probe = await compatibilityChecker(filePath, { ffmpegBin: resolvedBin, mimeType }).catch(() => ({
    compatible: false,
    codec: "",
    pixFmt: "",
    probeFailed: true
  }));

  const normalizedMime = String(mimeType || "").trim().toLowerCase();
  const needsCompatibilityTranscode =
    originalExt !== ".mp4" ||
    (normalizedMime && normalizedMime !== "video/mp4") ||
    (!probe.probeFailed && !probe.compatible);

  try {
    const args = buildFfmpegArgs(filePath, tempOutputPath);
    await runner(args, { ffmpegBin: resolvedBin, timeoutMs });

    const optimizedStat = await fs.promises.stat(tempOutputPath);
    if (!optimizedStat.size || optimizedStat.size <= 0) {
      await fs.promises.rm(tempOutputPath, { force: true }).catch(() => {});
      return {
        optimized: false,
        finalPath: filePath,
        finalFilename: path.basename(filePath),
        finalMimeType: mimeType || "video/mp4",
        originalSize,
        finalSize: originalSize
      };
    }

    if (!needsCompatibilityTranscode && optimizedStat.size >= originalSize) {
      await fs.promises.rm(tempOutputPath, { force: true }).catch(() => {});
      return {
        optimized: false,
        finalPath: filePath,
        finalFilename: path.basename(filePath),
        finalMimeType: "video/mp4",
        originalSize,
        finalSize: originalSize
      };
    }

    await fs.promises.rename(tempOutputPath, targetMp4Path);
    if (path.resolve(filePath) !== path.resolve(targetMp4Path)) {
      await fs.promises.rm(filePath, { force: true }).catch(() => {});
    }

    return {
      optimized: true,
      finalPath: targetMp4Path,
      finalFilename: path.basename(targetMp4Path),
      finalMimeType: "video/mp4",
      originalSize,
      finalSize: optimizedStat.size
    };
  } catch (error) {
    await fs.promises.rm(tempOutputPath, { force: true }).catch(() => {});
    if (error && error.code === "ENOENT") {
      console.warn("⚠️ ffmpeg no está disponible en este entorno; se conserva el video original.");
    } else {
      console.warn("⚠️ No se pudo optimizar el video subido; se conserva el archivo original:", error?.message || error);
    }
    return {
      optimized: false,
      finalPath: filePath,
      finalFilename: path.basename(filePath),
      finalMimeType: mimeType || "video/mp4",
      originalSize,
      finalSize: originalSize
    };
  }
}

function extractLocalVideoFilename(videoUrl = "") {
  const clean = String(videoUrl || "").trim().split(/[?#]/)[0];
  if (!clean.startsWith("/uploads/videos/")) return "";
  const filename = clean.slice("/uploads/videos/".length);
  if (!filename || filename.includes("/") || filename.includes("\\") || filename.includes("..")) return "";
  return filename;
}

async function ensureOriginalVideoBackup(uploadsVideosDir, sourcePath, filename) {
  const backupDir = path.join(uploadsVideosDir, "_originals_backup");
  await fs.promises.mkdir(backupDir, { recursive: true });
  const backupPath = path.join(backupDir, filename);
  try {
    await fs.promises.access(backupPath);
  } catch (_err) {
    await fs.promises.copyFile(sourcePath, backupPath);
  }
  return backupPath;
}

async function repairIncompatibleLibraryVideos({
  uploadsVideosDir,
  Product,
  SiteSettings,
  ffmpegBin,
  timeoutMs = 120_000,
  runner = runFfmpeg,
  compatibilityChecker = inspectVideoCompatibility,
  logger = console
} = {}) {
  const summary = { checked: 0, repaired: 0, skipped: 0, failed: 0 };
  if (!uploadsVideosDir) return summary;

  const resolvedBin = resolveFfmpegBin(ffmpegBin);
  const targets = [];
  if (Product) {
    const products = await Product.find({});
    for (const product of products || []) {
      const filename = extractLocalVideoFilename(product.videoUrl);
      if (filename) targets.push({ doc: product, field: "videoUrl", filename });
    }
  }
  if (SiteSettings) {
    const settingsList = await SiteSettings.find({});
    for (const settings of settingsList || []) {
      const filename = extractLocalVideoFilename(settings.heroVideoUrl);
      if (filename) targets.push({ doc: settings, field: "heroVideoUrl", filename });
    }
  }

  const repairedByFilename = new Map();

  for (const target of targets) {
    const { doc, field, filename } = target;
    summary.checked += 1;

    if (repairedByFilename.has(filename)) {
      const newUrl = repairedByFilename.get(filename);
      if (newUrl && doc[field] !== newUrl) {
        doc[field] = newUrl;
        await doc.save();
        summary.repaired += 1;
      } else {
        summary.skipped += 1;
      }
      continue;
    }

    const sourcePath = path.join(uploadsVideosDir, filename);
    try {
      await fs.promises.access(sourcePath);
    } catch (_err) {
      summary.skipped += 1;
      continue;
    }

    const probe = await compatibilityChecker(sourcePath, { ffmpegBin: resolvedBin }).catch(() => ({
      compatible: false,
      probeFailed: true
    }));

    if (probe.probeFailed) {
      summary.skipped += 1;
      continue;
    }
    if (probe.compatible) {
      summary.skipped += 1;
      continue;
    }

    const parsed = path.parse(filename);
    const baseStem = parsed.name.replace(/-h264$/i, "");
    const targetFilename = `${baseStem}-h264.mp4`;
    const targetPath = path.join(uploadsVideosDir, targetFilename);
    const tempPath = path.join(uploadsVideosDir, `${baseStem}-h264.tmp.mp4`);

    try {
      await ensureOriginalVideoBackup(uploadsVideosDir, sourcePath, filename);
      await runner(buildFfmpegArgs(sourcePath, tempPath), { ffmpegBin: resolvedBin, timeoutMs });
      const stat = await fs.promises.stat(tempPath);
      if (!stat.size || stat.size <= 0) {
        throw new Error("El archivo transcodificado quedó vacío");
      }
      const verifyProbe = await compatibilityChecker(tempPath, { ffmpegBin: resolvedBin, mimeType: "video/mp4" });
      if (!verifyProbe.compatible && !verifyProbe.probeFailed) {
        throw new Error(`El archivo generado no es compatible (${verifyProbe.codec}/${verifyProbe.pixFmt})`);
      }

      await fs.promises.rename(tempPath, targetPath);
      const newUrl = `/uploads/videos/${targetFilename}`;
      repairedByFilename.set(filename, newUrl);
      doc[field] = newUrl;
      await doc.save();
      summary.repaired += 1;
      logger.info?.(`🎬 Video reparado para compatibilidad universal: ${filename} -> ${targetFilename}`);
    } catch (error) {
      await fs.promises.rm(tempPath, { force: true }).catch(() => {});
      summary.failed += 1;
      logger.warn?.(`⚠️ No se pudo reparar el video ${filename}:`, error?.message || error);
    }
  }

  return summary;
}

module.exports = {
  IMAGE_UPLOAD_MAX_SIZE_MB,
  VIDEO_UPLOAD_MAX_SIZE_MB,
  VIDEO_MIME_TYPES,
  resolveFfmpegBin,
  isOptimizableVideoMime,
  buildFfmpegArgs,
  parseFfmpegStreamInfo,
  inspectVideoCompatibility,
  optimizeUploadedVideo,
  repairIncompatibleLibraryVideos
};
