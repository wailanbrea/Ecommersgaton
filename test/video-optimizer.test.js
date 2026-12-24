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
  optimizeUploadedVideo
} = require("../src/services/videoOptimizer");

test("buildFfmpegArgs genera perfil MP4 H.264 Full HD faststart compatible con móviles", () => {
  assert.equal(IMAGE_UPLOAD_MAX_SIZE_MB, 25);
  assert.equal(VIDEO_UPLOAD_MAX_SIZE_MB, 95);
  assert.equal(isOptimizableVideoMime("video/mp4"), true);
  assert.equal(isOptimizableVideoMime("video/quicktime"), true);
  assert.equal(isOptimizableVideoMime("video/webm"), true);
  assert.equal(isOptimizableVideoMime("image/png"), false);

  const args = buildFfmpegArgs("/tmp/in.mov", "/tmp/out.mp4");
  assert.ok(args.includes("libx264"));
  assert.ok(args.includes("yuv420p"));
  assert.ok(args.includes("+faststart"));
  assert.ok(args.includes("30"));
  assert.ok(args.includes("aac"));
  assert.equal(args[args.length - 1], "/tmp/out.mp4");
});

test("optimizeUploadedVideo reemplaza MP4 pesado cuando el comprimido es menor", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gaton-vid-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const input = path.join(dir, "producto-1.mp4");
  await fs.writeFile(input, Buffer.alloc(1000, 1));

  const res = await optimizeUploadedVideo(input, {
    mimeType: "video/mp4",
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

test("optimizeUploadedVideo convierte MOV a MP4 y elimina el archivo MOV original", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gaton-vid-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const input = path.join(dir, "clip-iphone.mov");
  await fs.writeFile(input, Buffer.alloc(800, 3));

  const res = await optimizeUploadedVideo(input, {
    mimeType: "video/quicktime",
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

test("optimizeUploadedVideo conserva el MP4 original si el resultado no reduce peso o si ffmpeg falla", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gaton-vid-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const input = path.join(dir, "ya-optimizado.mp4");
  await fs.writeFile(input, Buffer.alloc(400, 5));

  const bigger = await optimizeUploadedVideo(input, {
    mimeType: "video/mp4",
    runner: async (args) => {
      await fs.writeFile(args[args.length - 1], Buffer.alloc(600, 6));
    }
  });
  assert.equal(bigger.optimized, false);
  assert.equal(bigger.finalSize, 400);
  assert.equal((await fs.stat(input)).size, 400);

  const missingBin = await optimizeUploadedVideo(input, {
    mimeType: "video/mp4",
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
