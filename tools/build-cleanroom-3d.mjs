// Bundle the cleanroom viewer. Requires vendor-src/node_modules (three and esbuild).
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "vendor-src/package.json"));
const esbuild = require("esbuild");

await esbuild.build({
  absWorkingDir: path.join(root, "vendor-src"),
  entryPoints: [path.join(root, "tools/cleanroom-3d.mjs")],
  bundle: true,
  minify: true,
  format: "esm",
  platform: "browser",
  legalComments: "eof",
  outfile: path.join(root, "site/vendor/cleanroom-3d.js"),
  nodePaths: [path.join(root, "vendor-src/node_modules")],
});

const built = pathToFileURL(path.join(root, "site/vendor/cleanroom-3d.js")).href;
console.log(built);
