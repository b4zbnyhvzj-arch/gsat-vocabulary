// Writes the SHA-256 of every offline file into sw.js. Run after the last change to any of them:
//   node scripts/asset-hashes.mjs
import {createHash} from "node:crypto";
import {readFileSync,writeFileSync} from "node:fs";
import {fileURLToPath} from "node:url";

const block = /(\/\/ hashes:start\n)[\s\S]*?(\/\/ hashes:end\n)/;
export function stampHashes(sw, read) {
  const list = sw.match(/const assets = \[([\s\S]*?)\]\.map/)?.[1];
  if (!list || !block.test(sw)) throw Error("Unexpected sw.js");
  const lines = [...list.matchAll(/"\.\/([^"]+)"/g)].map(([, path]) =>
    `  "./${path}": "${createHash("sha256").update(read(path)).digest("hex")}",\n`);
  return sw.replace(block, (_, start, end) => start + "const hashes = {\n" + lines.join("") + "};\n" + end);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = path => new URL("../" + path, import.meta.url);
  const sw = readFileSync(file("sw.js"), "utf8");
  const next = stampHashes(sw, path => readFileSync(file(path)));
  if (next !== sw) writeFileSync(file("sw.js"), next);
  console.log(next === sw ? "sw.js hashes already match" : "sw.js hashes updated");
}
