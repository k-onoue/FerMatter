import { readFile, readdir, realpath, stat } from "node:fs/promises";
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { homedir } from "node:os";
import type { Equation, Project } from "./worker";

export const isWithin = (base: string, file: string) => {
  const rel = relative(base, file);
  return rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
};
export const exists = (file: string) =>
  stat(file).then(
    (s) => s.isFile(),
    () => false,
  );
export const normalize = (text: string) => text.replace(/\r\n/g, "\n");
export function selection(text: string): Equation {
  const source = text.trim();
  if (!source)
    throw new Error("Select a formula or place the cursor inside one.");
  const kind = source.startsWith("\\begin{tikzpicture}")
    ? "figure"
    : /^\$(?!\$)|^\\\(|^\\begin\{math\}/.test(source)
      ? "inline"
      : "block";
  return { source, kind };
}

export async function readText(file: string, buffers: Record<string, string>) {
  if (Object.hasOwn(buffers, file)) return buffers[file];
  const info = await stat(file);
  if (!info.isFile() || info.size > 10 * 1024 * 1024)
    throw new Error("Choose a TeX file up to 10 MiB.");
  return normalize(await readFile(file, "utf8"));
}
const documentStart = /\\begin\s*\{document\}/;
function isMain(text: string) {
  return documentStart.test(text.replace(/(^|[^\\])%.*/gm, "$1"));
}
export async function projectFor(
  main: string,
  buffers: Record<string, string>,
  workspace: string,
): Promise<Project> {
  const root = dirname(main);
  const base = await realpath(workspace);
  const real = await realpath(root);
  if (
    !isWithin(base, real) ||
    !isWithin(real, await realpath(main)) ||
    real === homedir() ||
    dirname(real) === real ||
    extname(main) !== ".tex"
  ) {
    throw new Error(
      "Open the folder containing the main TeX file as a trusted workspace.",
    );
  }
  const text = await readText(main, buffers);
  if (!isMain(text))
    throw new Error("Select the main file containing \\begin{document}.");
  const magic =
    /^\s*%\s*!\s*tex\s+(?:ts-)?program\s*=\s*(pdflaTeX|xelatex|lualatex)\b/im.exec(
      text,
    );
  const rc =
    (await exists(join(root, "latexmkrc"))) ||
    (await exists(join(root, ".latexmkrc")));
  return {
    root,
    main: basename(main),
    engine: magic?.[1].toLowerCase() ?? (rc ? "project" : "pdflatex"),
  };
}

// Only look up the directory chain inside this workspace. Never execute a root directive.
export async function candidates(
  file: string,
  workspace: string,
  buffers: Record<string, string>,
): Promise<string[]> {
  const pdf = extname(file) === ".pdf";
  if (!pdf) {
    const text = await readText(file, buffers);
    const magic = /^\s*%\s*!\s*tex\s+root\s*=\s*(.+?)\s*$/im.exec(text);
    if (magic) {
      const main = resolve(dirname(file), magic[1].replace(/^"|"$/g, ""));
      if (!isWithin(workspace, main))
        throw new Error("TeX root is outside the workspace.");
      return [main];
    }
    if (isMain(text)) return [file];
  }
  const matches: string[] = [];
  for (
    let folder = dirname(file);
    isWithin(workspace, folder);
    folder = dirname(folder)
  ) {
    const files = (await readdir(folder, { withFileTypes: true })).filter(
      (e) => e.isFile() && e.name.endsWith(".tex"),
    );
    if (pdf) {
      const same = files.find(
        (e) => e.name === basename(file, ".pdf") + ".tex",
      );
      if (same) return [join(folder, same.name)];
    }
    for (const entry of files.slice(0, 64)) {
      const path = join(folder, entry.name);
      if (isMain(await readText(path, buffers).catch(() => "")))
        matches.push(path);
    }
    if ((!pdf && matches.length) || dirname(folder) === folder) break;
  }
  return matches;
}

export async function syncFile(pdf: string) {
  for (const suffix of [".synctex.gz", ".synctex"]) {
    const path = pdf.slice(0, -4) + suffix;
    if (await exists(path)) return path;
  }
  throw new Error(
    "Build the paper with -synctex=1, then open the PDF next to its SyncTeX file.",
  );
}

export async function checkBuild(
  pdf: string,
  sync: string,
  files: string[],
  buffers: Record<string, string>,
) {
  const info = await stat(pdf);
  if (!info.isFile() || info.size > 150 * 1024 * 1024)
    throw new Error("Choose a PDF up to 150 MiB.");
  const mapping = await stat(sync);
  const built = Math.min(info.mtimeMs, mapping.mtimeMs);
  const times = [info.mtimeMs, mapping.mtimeMs];
  for (const file of files) {
    const mtime = (await stat(file)).mtimeMs;
    if (Object.hasOwn(buffers, file) || mtime > built) {
      throw new Error(
        "The source has changed. Save it, rebuild the PDF and refresh FerMatter.",
      );
    }
    times.push(mtime);
  }
  return times.join(",");
}
