import { copyFileSync, cpSync, mkdirSync } from "node:fs";
const assets = "dist/pdfjs";
mkdirSync(assets, { recursive: true });
for (const file of ["pdf.min.mjs", "pdf.worker.min.mjs"]) {
  copyFileSync("node_modules/pdfjs-dist/build/" + file, assets + "/" + file);
}
for (const item of ["cmaps", "standard_fonts", "wasm", "LICENSE"]) {
  cpSync("node_modules/pdfjs-dist/" + item, assets + "/" + item, {
    recursive: true,
  });
}
for (const file of ["LICENSE", "NOTICE"])
  copyFileSync("../" + file, "dist/" + file);
