const path = require("node:path");
const sharp = require(
  require.resolve("sharp", { paths: [path.join(__dirname, "../apps/api")] }),
);
const fs = require("node:fs/promises");
const crypto = require("node:crypto");
const root = path.resolve(__dirname, "..");
(async () => {
  const mark = path.join(root, "assets/brand/source/mark.png"),
    word = path.join(root, "assets/brand/source/wordmark.png");
  const icon = await fs.readFile(path.join(root, "assets/brand/source/favicon.ico"));
  const outputs = { "favicon.ico": icon, "wordmark-print-v2.png": await fs.readFile(path.join(root, "assets/brand/legacy/wordmark-print-v2.png")) };
  for (const size of [64, 128])
    outputs[`mark-${size}.webp`] = await sharp(mark)
      .resize(size, size)
      .webp({ lossless: true, effort: 6 })
      .toBuffer();
  for (const size of [432, 864])
    outputs[`wordmark-${size}.webp`] = await sharp(word)
      .resize({ width: size })
      .webp({ lossless: true, effort: 6 })
      .toBuffer();
  outputs["favicon-32.png"] = await sharp(mark)
    .resize(32, 32)
    .png({ compressionLevel: 9 })
    .toBuffer();
  outputs["favicon-192.png"] = await sharp(mark).resize(192, 192).png({ compressionLevel: 9 }).toBuffer();
  outputs["apple-touch-icon.png"] = await sharp(mark)
    .resize(180, 180)
    .png({ compressionLevel: 9 })
    .toBuffer();
  outputs["wordmark-print.png"] = await sharp(word)
    .resize({ width: 1086 })
    .png({ compressionLevel: 9 })
    .toBuffer();
  // Storefront-only responsive derivatives retain the approved logotype and alpha.
  // Keep legacy/admin/print/mobile assets byte-identical.
  const storefrontOutputs = {};
  for (const size of [192, 288, 432, 576, 864])
    storefrontOutputs[`wordmark-ui-${size}.webp`] = await sharp(word)
      .resize({ width: size })
      .webp({ nearLossless: true, quality: 60, effort: 6 })
      .toBuffer();
  const manifest = { revision: "operator-2026-11-04", sources: {}, files: {}, storefrontFiles: {} };
  for (const [name, p] of Object.entries({ mark, wordmark: word, favicon: path.join(root, "assets/brand/source/favicon.ico") }))
    manifest.sources[name] = crypto
      .createHash("sha256")
      .update(await fs.readFile(p))
      .digest("hex");
  for (const [name, bytes] of Object.entries(outputs)) {
    const m = name.endsWith(".ico") ? {} : await sharp(bytes).metadata();
    manifest.files[name] = {
      sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
      bytes: bytes.length,
      width: m.width,
      height: m.height,
    };
  }
  for (const [name, bytes] of Object.entries(storefrontOutputs)) {
    const m = await sharp(bytes).metadata();
    manifest.storefrontFiles[name] = {
      sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
      bytes: bytes.length,
      width: m.width,
      height: m.height,
    };
  }
  for (const app of ["admin", "web"]) {
    const dir = path.join(root, `apps/${app}/public/brand`);
    await fs.mkdir(dir, { recursive: true });
    for (const [name, bytes] of Object.entries(app === "web" ? { ...outputs, ...storefrontOutputs } : outputs)) {
      const target = path.join(dir, name);
      if (process.argv.includes("--check")) {
        if (!bytes.equals(await fs.readFile(target)))
          throw new Error("Generated brand asset differs.");
      } else await fs.writeFile(target, bytes);
    }
    const rootIcon = path.join(root, `apps/${app}/public/favicon.ico`);
    if (process.argv.includes("--check")) {
      if (!icon.equals(await fs.readFile(rootIcon))) throw new Error("Root favicon differs.");
    } else await fs.writeFile(rootIcon, icon);
  }
  const manifestPath = path.join(root, "assets/brand/manifest.json");
  const manifestText = JSON.stringify(manifest, null, 2) + "\n";
  if (process.argv.includes("--check")) {
    if (manifestText !== (await fs.readFile(manifestPath, "utf8")))
      throw new Error("Brand manifest differs.");
  } else await fs.writeFile(manifestPath, manifestText);
  console.log(
    JSON.stringify({
      generatedBytes: Object.values({ ...outputs, ...storefrontOutputs }).reduce(
        (sum, b) => sum + b.length,
        0,
      ),
      files: manifest.files,
      storefrontFiles: manifest.storefrontFiles,
    }),
  );
})().catch(() => {
  console.error("Brand asset generation failed.");
  process.exitCode = 1;
});
