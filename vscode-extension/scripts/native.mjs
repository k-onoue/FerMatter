import { execFileSync } from "node:child_process";
import { copyFileSync, chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
// Tauri's build script expects the desktop resource manifests even for standalone workers.
execFileSync(process.execPath, ["../desktop-app/scripts/prepare-assets.mjs"], {
  stdio: "inherit",
});
const root = "../desktop-app/src-tauri";
const exe = "fermatter-vscode" + (process.platform === "win32" ? ".exe" : "");
execFileSync(
  "cargo",
  [
    "build",
    "--locked",
    "--release",
    "--example",
    "fermatter-vscode",
    "--manifest-path",
    root + "/Cargo.toml",
  ],
  { stdio: "inherit" },
);
mkdirSync("dist", { recursive: true });
copyFileSync(
  join(
    process.env.CARGO_TARGET_DIR || root + "/target",
    "release/examples",
    exe,
  ),
  "dist/" + exe,
);
chmodSync("dist/" + exe, 0o755);
copyFileSync(
  "../desktop-app/public/vendor/RUST-LICENSES.txt",
  "dist/RUST-LICENSES.txt",
);
