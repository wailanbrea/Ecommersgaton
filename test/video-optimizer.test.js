const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const {
  IMAGE_UPLOAD_MAX_SIZE_MB,
  VIDEO_UPLOAD_MAX_SIZE_MB,
  isOptimizableVideoMime,
  buildFfmpegArgs,
  parseFfmpegStreamInfo,
  optimizeUploadedVideo,
  repairIncompatibleLibraryVideos
} = require("../src/services/videoOptimizer");

test("buildFfmpegArgs genera perfil MP4 H.264 Main L4.1 yuv420p faststart compatible con Edge y móviles", () => {
  assert.equal(IMAGE_UPLOAD_MAX_SIZE_MB, 25);
  assert.equal(VIDEO_UPLOAD_MAX_SIZE_MB, 95);
  assert.equal(isOptimizableVideoMime("video/mp4"), true);
  assert.equal(isOptimizableVideoMime("video/quicktime"), true);
  assert.equal(isOptimizableVideoMime("video/webm"), true);
  assert.equal(isOptimizableVideoMime("image/png"), false);

  const args = buildFfmpegArgs("/tmp/in.mov", "/tmp/out.mp4");
  assert.ok(args.includes("-map"));
  assert.ok(args.includes("0:v:0"));
  assert.ok(args.includes("0:a:0?"));
  assert.ok(args.includes("libx264"));
  assert.ok(args.includes("main"));
  assert.ok(args.includes("4.1"));
  assert.ok(args.includes("yuv420p"));
  assert.ok(args.includes("+faststart"));
  assert.ok(args.includes("30"));
  assert.ok(args.includes("aac"));
  assert.equal(args[args.length - 1], "/tmp/out.mp4");
});

test("parseFfmpegStreamInfo extrae codec y formato de píxel desde stderr de ffmpeg", () => {
  const hevcStderr = "  Stream #0:1[0x2](und): Video: hevc (Main 10) (hvc1 / 0x31637668), yuv420p10le(tv, bt2020nc/bt2020/arib-std-b67), 1080x1920, 12994 kb/s, 30 fps";
  assert.deepEqual(parseFfmpegStreamInfo(hevcStderr), { codec: "hevc", pixFmt: "yuv420p10le" });

  const h264Stderr = "  Stream #0:0[0x1](und): Video: h264 (Main) (avc1 / 0x31637661), yuv420p(tv, bt709, progressive), 720x1280, 1791 kb/s, 30 fps";
  assert.deepEqual(parseFfmpegStreamInfo(h264Stderr), { codec: "h264", pixFmt: "yuv420p" });
});

test("optimizeUploadedVideo reemplaza MP4 pesado cuando el comprimido es menor", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gaton-vid-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const input = path.join(dir, "producto-1.mp4");
  await fs.writeFile(input, Buffer.alloc(1000, 1));

  const res = await optimizeUploadedVideo(input, {
    mimeType: "video/mp4",
    compatibilityChecker: async () => ({ compatible: true, codec: "h264", pixFmt: "yuv420p", probeFailed: false }),
    runner: async (args) => {
      const outPath = args[args.length - 1];
      await fs.writeFile(outPath, Buffer.alloc(320, 2));
    }
  });

  assert.equal(res.optimized, true);
  assert.equal(res.finalFilename, "producto-1.mp4");
  assert.equal(res.finalMimeType, "video/mp4");
  assert.equal(res.finalSize, 320);
  const stat = await fs.stat(res.finalPath);
  assert.equal(stat.size, 320);
  await assert.rejects(() => fs.stat(path.join(dir, "producto-1.opt.mp4")));
});

test("optimizeUploadedVideo fuerza transcodificación de MP4 HEVC/10-bit aunque el resultado sea mayor", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gaton-hevc-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const input = path.join(dir, "iphone-hevc.mp4");
  await fs.writeFile(input, Buffer.alloc(400, 1));

  const res = await optimizeUploadedVideo(input, {
    mimeType: "video/mp4",
    compatibilityChecker: async () => ({ compatible: false, codec: "hevc", pixFmt: "yuv420p10le", probeFailed: false }),
    runner: async (args) => {
      const outPath = args[args.length - 1];
      await fs.writeFile(outPath, Buffer.alloc(750, 2));
    }
  });

  assert.equal(res.optimized, true);
  assert.equal(res.finalFilename, "iphone-hevc.mp4");
  assert.equal(res.finalSize, 750);
  assert.equal((await fs.stat(input)).size, 750);
});

test("optimizeUploadedVideo convierte MOV a MP4 y elimina el archivo MOV original", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gaton-vid-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const input = path.join(dir, "clip-iphone.mov");
  await fs.writeFile(input, Buffer.alloc(800, 3));

  const res = await optimizeUploadedVideo(input, {
    mimeType: "video/quicktime",
    compatibilityChecker: async () => ({ compatible: false, codec: "hevc", pixFmt: "yuv420p10le", probeFailed: false }),
    runner: async (args) => {
      const outPath = args[args.length - 1];
      await fs.writeFile(outPath, Buffer.alloc(450, 4));
    }
  });

  assert.equal(res.optimized, true);
  assert.equal(res.finalFilename, "clip-iphone.mp4");
  assert.equal(res.finalMimeType, "video/mp4");
  assert.equal((await fs.stat(res.finalPath)).size, 450);
  await assert.rejects(() => fs.stat(input));
});

test("optimizeUploadedVideo conserva el MP4 H.264 original si el resultado no reduce peso o si ffmpeg falla", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gaton-vid-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const input = path.join(dir, "ya-optimizado.mp4");
  await fs.writeFile(input, Buffer.alloc(400, 5));

  const bigger = await optimizeUploadedVideo(input, {
    mimeType: "video/mp4",
    compatibilityChecker: async () => ({ compatible: true, codec: "h264", pixFmt: "yuv420p", probeFailed: false }),
    runner: async (args) => {
      await fs.writeFile(args[args.length - 1], Buffer.alloc(600, 6));
    }
  });
  assert.equal(bigger.optimized, false);
  assert.equal(bigger.finalSize, 400);
  assert.equal((await fs.stat(input)).size, 400);

  const missingBin = await optimizeUploadedVideo(input, {
    mimeType: "video/mp4",
    compatibilityChecker: async () => ({ compatible: true, codec: "h264", pixFmt: "yuv420p", probeFailed: false }),
    runner: async () => {
      const err = new Error("spawn ffmpeg ENOENT");
      err.code = "ENOENT";
      throw err;
    }
  });
  assert.equal(missingBin.optimized, false);
  assert.equal(missingBin.finalPath, input);
  assert.equal((await fs.stat(input)).size, 400);
});

test("repairIncompatibleLibraryVideos respalda originales, transcodifica incompatibles y es idempotente", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gaton-repair-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const movFile = path.join(dir, "collar-eje.mov");
  const okFile = path.join(dir, "llavero.mp4");
  await fs.writeFile(movFile, Buffer.from("MOV-HEVC-ORIGINAL"));
  await fs.writeFile(okFile, Buffer.from("MP4-H264-OK"));

  let saveCount = 0;
  const products = [
    {
      _id: "p1",
      videoUrl: "/uploads/videos/collar-eje.mov",
      async save() { saveCount += 1; }
    },
    {
      _id: "p2",
      videoUrl: "/uploads/videos/llavero.mp4",
      async save() { saveCount += 1; }
    }
  ];
  const Product = { find: async () => products };
  const SiteSettings = { find: async () => [] };

  const checker = async (filePath) => {
    if (filePath.endsWith("-h264.mp4") || filePath.endsWith("-h264.tmp.mp4") || filePath.endsWith("llavero.mp4")) {
      return { compatible: true, codec: "h264", pixFmt: "yuv420p", probeFailed: false };
    }
    return { compatible: false, codec: "hevc", pixFmt: "yuv420p10le", probeFailed: false };
  };

  const runner = async (args) => {
    const outPath = args[args.length - 1];
    await fs.writeFile(outPath, Buffer.from("MP4-H264-CONVERTED"));
  };

  const firstRun = await repairIncompatibleLibraryVideos({
    uploadsVideosDir: dir,
    Product,
    SiteSettings,
    compatibilityChecker: checker,
    runner,
    logger: { info() {}, warn() {} }
  });

  assert.equal(firstRun.repaired, 1);
  assert.equal(firstRun.skipped, 1);
  assert.equal(firstRun.failed, 0);
  assert.equal(saveCount, 1);
  assert.equal(products[0].videoUrl, "/uploads/videos/collar-eje-h264.mp4");
  assert.equal(await fs.readFile(path.join(dir, "_originals_backup", "collar-eje.mov"), "utf8"), "MOV-HEVC-ORIGINAL");
  assert.equal(await fs.readFile(path.join(dir, "collar-eje-h264.mp4"), "utf8"), "MP4-H264-CONVERTED");

  // Segunda ejecución: idempotente, no vuelve a transcodificar ni guardar
  const secondRun = await repairIncompatibleLibraryVideos({
    uploadsVideosDir: dir,
    Product,
    SiteSettings,
    compatibilityChecker: checker,
    runner,
    logger: { info() {}, warn() {} }
  });
  assert.equal(secondRun.repaired, 0);
  assert.equal(secondRun.skipped, 2);
  assert.equal(saveCount, 1);
});
