import * as vscode from "vscode";
import { basename, dirname, extname, join, relative } from "node:path";
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { candidates, exists, isWithin, normalize, projectFor } from "./project";
import {
  run,
  type Draft,
  type Equation,
  type Project,
  type Scan,
} from "./worker";

export function requireLocal(uri: vscode.Uri) {
  if (!vscode.workspace.isTrusted || uri.scheme !== "file")
    throw new Error("Open a trusted local workspace to use FerMatter.");
}

export function buffers(root: string) {
  const values: Record<string, string> = Object.create(null);
  for (const doc of vscode.workspace.textDocuments) {
    if (
      doc.isDirty &&
      doc.uri.scheme === "file" &&
      /\.(tex|sty|cls|ltx|def)$/i.test(doc.fileName) &&
      isWithin(root, doc.fileName)
    ) {
      values[doc.fileName] = normalize(doc.getText());
    }
  }
  return values;
}

export async function pick(ext: "pdf" | "tex" | "svg", folder?: string) {
  const chosen = await vscode.window.showOpenDialog({
    canSelectMany: false,
    defaultUri: folder ? vscode.Uri.file(folder) : undefined,
    filters: { [ext.toUpperCase()]: [ext] },
  });
  if (!chosen) throw new vscode.CancellationError();
  requireLocal(chosen[0]);
  return chosen[0];
}

export async function resolveProject(
  uri: vscode.Uri,
  signal?: AbortSignal,
): Promise<Project> {
  requireLocal(uri);
  const file = uri.fsPath;
  const folder = vscode.workspace.getWorkspaceFolder(uri)?.uri.fsPath;
  if (!folder)
    throw new Error("Open the folder containing this paper in VS Code first.");
  const edits = buffers(folder);
  const paths = await candidates(file, folder, edits);
  if (paths.length > 1 && file.endsWith(".tex")) {
    const matching: string[] = [];
    for (const path of paths) {
      const root = dirname(path);
      const scan = await run<Scan>(
        { op: "scan", root, main: basename(path) },
        signal,
      ).catch(() => undefined);
      signal?.throwIfAborted();
      if (scan?.files.some((name) => join(root, name) === file))
        matching.push(path);
    }
    if (matching.length === 1) return projectFor(matching[0], edits, folder);
  }
  let main = paths[0];
  if (!paths.length) main = (await pick("tex", folder)).fsPath;
  else if (paths.length > 1) {
    const choice = await vscode.window.showQuickPick(
      paths.map((path) => ({ label: relative(folder, path), path })),
      { title: "Select the main TeX file" },
    );
    if (!choice) throw new vscode.CancellationError();
    main = choice.path;
  }
  return projectFor(main, edits, folder);
}

export async function pdfFor(uri: vscode.Uri) {
  const { root, main } = await resolveProject(uri);
  const name = basename(main, ".tex") + ".pdf";
  const pdfs = [];
  for (const folder of ["", "build", "out", "output", ".build"]) {
    const file = join(root, folder, name);
    if (
      (await exists(file)) &&
      ((await exists(file.slice(0, -4) + ".synctex.gz")) ||
        (await exists(file.slice(0, -4) + ".synctex")))
    )
      pdfs.push(file);
  }
  if (pdfs.length === 1) return vscode.Uri.file(pdfs[0]);
  return pick("pdf", root);
}

export function defaultDraft(item: Equation): Draft {
  return {
    source: item.source,
    kind: item.kind,
    fontSize: 30,
    color: "#000000",
  };
}
export type Artwork = { path: string; svg: string };

let scratch: Promise<string> | undefined;
const recent: string[] = [];
export async function cleanup() {
  if (scratch) await rm(await scratch, { recursive: true, force: true });
}

export async function render(
  project: Project | undefined,
  draft: Draft,
  useColor: boolean,
  signal: AbortSignal,
): Promise<Artwork> {
  const changes: Record<string, string> = Object.create(null);
  if (project) {
    for (const [file, text] of Object.entries(buffers(project.root))) {
      changes[relative(project.root, file)] = text;
    }
  }
  const svg = await run<string>(
    {
      op: "render",
      ...project,
      buffers: changes,
      draft: { ...draft, exportFormat: "svg" },
      useColor,
    },
    signal,
  );
  signal.throwIfAborted();
  scratch ??= mkdtemp(join(tmpdir(), "fermatter-vscode-"));
  const path = join(await scratch, "equation-" + randomUUID() + ".svg");
  await writeFile(path, svg, { flag: "wx", mode: 0o600 });
  recent.push(path);
  if (recent.length > 64) await rm(recent.shift()!, { force: true });
  signal.throwIfAborted();
  return { path, svg };
}

export async function copy(art: Artwork) {
  if (process.platform === "win32" || process.platform === "darwin") {
    await run({ op: "copy", path: art.path });
    return "SVG copied";
  }
  await vscode.env.clipboard.writeText(art.svg);
  return "SVG markup copied";
}

export async function save(art: Artwork, origin: vscode.Uri) {
  const file = origin.fsPath;
  const name =
    extname(file) === ".svg"
      ? basename(file, ".svg") + "-edited.svg"
      : "equation.svg";
  const uri = await vscode.window.showSaveDialog({
    title: "Export Equation as SVG",
    defaultUri: vscode.Uri.file(join(dirname(file), name)),
    filters: { SVG: ["svg"] },
  });
  if (!uri) return;
  requireLocal(uri);
  if (extname(uri.fsPath).toLowerCase() !== ".svg")
    throw new Error("Choose an .svg file.");
  const tmp = join(dirname(uri.fsPath), ".fermatter-" + randomUUID() + ".tmp");
  await writeFile(tmp, art.svg, { flag: "wx" });
  try {
    await rename(tmp, uri.fsPath);
  } finally {
    await rm(tmp, { force: true });
  }
  return "Saved " + basename(uri.fsPath);
}

export async function showError(error: unknown) {
  if (
    error instanceof vscode.CancellationError ||
    (error instanceof Error && error.name === "AbortError")
  )
    return;
  const message = error instanceof Error ? error.message : String(error);
  await vscode.window.showErrorMessage("FerMatter · " + message.slice(-1200));
}
