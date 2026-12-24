import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
const target = process.platform + "-" + process.arch;
mkdirSync("build", { recursive: true });
execFileSync(
  process.execPath,
  [
    "node_modules/@vscode/vsce/vsce",
    "package",
    "--no-dependencies",
    "--target",
    target,
    "--out",
    "build/fermatter-" + target + ".vsix",
  ],
  { stdio: "inherit" },
);
