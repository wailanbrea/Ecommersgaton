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

function isOptimizableVideoMime(mimeType = "") {
  return VIDEO_MIME_TYPES.has(String(mimeType || "").trim().toLowerCase());
}

function buildFfmpegArgs(inputPath, outputPath) {
  return [
    "-y",
    "-hide_banner",
    "-loglevel", "error",
    "-i", inputPath,
    // Keep aspect ratio and orientation; downscale 4K to Full HD (max 1920px on longest side) with even dimensions
    "-vf", "scale='if(gte(iw,ih),min(1920,iw),-2)':'if(gte(iw,ih),-2,min(1920,ih))'",
    "-c:v", "libx264",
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

function runFfmpeg(args, { ffmpegBin = "ffmpeg", timeoutMs = 90_000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(ffmpegBin, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (error) => {
      if (error) return reject(error);
      return resolve();
    });
  });
}

async function optimizeUploadedVideo(filePath, {
  mimeType = "",
  ffmpegBin = process.env.FFMPEG_BIN || "ffmpeg",
  timeoutMs = 90_000,
  runner = runFfmpeg
} = {}) {
  const originalStat = await fs.promises.stat(filePath);
  const originalSize = originalStat.size;
  const parsed = path.parse(filePath);
  const originalExt = parsed.ext.toLowerCase();
  const tempOutputPath = path.join(parsed.dir, `${parsed.name}.opt.mp4`);
  const targetMp4Path = path.join(parsed.dir, `${parsed.name}.mp4`);

  try {
    const args = buildFfmpegArgs(filePath, tempOutputPath);
    await runner(args, { ffmpegBin, timeoutMs });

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

    const forceMp4Conversion = originalExt !== ".mp4" || String(mimeType || "").toLowerCase() !== "video/mp4";
    if (!forceMp4Conversion && optimizedStat.size >= originalSize) {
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

module.exports = {
  IMAGE_UPLOAD_MAX_SIZE_MB,
  VIDEO_UPLOAD_MAX_SIZE_MB,
  VIDEO_MIME_TYPES,
  isOptimizableVideoMime,
  buildFfmpegArgs,
  optimizeUploadedVideo
};
