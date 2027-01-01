import * as vscode from "vscode";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  copy,
  defaultDraft,
  render,
  save,
  buffers,
  requireLocal,
  resolveProject,
  type Artwork,
} from "./actions";
import { checkBuild, syncFile } from "./project";
import {
  Latest,
  run,
  type Project,
  type Draft,
  type Hit,
  type Scan,
} from "./worker";

type Input =
  { kind: "tex"; project: Project; draft: Draft } | { kind: "pdf" | "svg" };
type Message = {
  type: string;
  id: number;
  page: number;
  x: number;
  y: number;
  open: boolean;
  source: string;
  size: number;
  color: string;
  useColor: boolean;
  authorize: boolean;
};

async function paper(uri: vscode.Uri, signal: AbortSignal) {
  const pdf = uri.fsPath;
  const sync = await syncFile(pdf);
  const project = await resolveProject(uri, signal);
  const { root, main } = project;
  const scan = await run<Scan>({ op: "scan", root, main }, signal);
  const sources = scan.files.map((name) => join(root, name));
  const stamp = () => checkBuild(pdf, sync, sources, buffers(root));
  const version = await stamp();
  const verify = async () => {
    if (version !== (await stamp()))
      throw new Error("The PDF or its source changed. Refresh the preview.");
  };
  const document = {
    pdfPath: pdf,
    sourceRoot: root,
    targets: scan.targets.map(({ id, file, kind, line, endLine }) => ({
      id,
      file,
      kind,
      line,
      endLine,
    })),
  };
  const data = new Uint8Array(await readFile(pdf, { signal }));
  await verify();
  return { project, data, verify, document, targets: scan.targets };
}

export function attach(
  context: vscode.ExtensionContext,
  panel: vscode.WebviewPanel,
  uri: vscode.Uri,
  input: Input,
) {
  requireLocal(uri);
  const view = panel.webview;
  const asset = (path: string) =>
    vscode.Uri.joinPath(context.extensionUri, path);
  view.options = {
    enableScripts: true,
    localResourceRoots: [asset("media"), asset("dist/pdfjs")],
  };
  const send = (type: string, id: number, props: object = {}) =>
    view.postMessage({ type, id, ...props });
  const latest = new Latest();
  let document: Omit<Awaited<ReturnType<typeof paper>>, "data"> | undefined;
  let project: Project | undefined;
  let initial: Draft | undefined;
  let approved = input.kind !== "svg";
  let current: { id: number; art: Artwork } | undefined;

  async function preview(
    id: number,
    draft: Draft,
    useColor: boolean,
    signal: AbortSignal,
  ) {
    if (!approved)
      throw new Error("Review the embedded LaTeX and press Render first.");
    await document?.verify();
    const art = await render(project, draft, useColor, signal);
    await document?.verify();
    signal.throwIfAborted();
    current = { id, art };
    await send("preview", id, {
      image: Buffer.from(art.svg).toString("base64"),
      file: vscode.Uri.file(art.path).toString(),
    });
  }

  async function receive(m: Message) {
    const { type, id } = m;
    if (!Number.isSafeInteger(id)) return;
    if (type === "copy" || type === "save") {
      if (current?.id !== id) return;
      const output = current.art;
      const message =
        type === "copy" ? await copy(output) : await save(output, uri);
      if (message) await send("notice", id, { message });
      return;
    }
    if (type === "cancel") {
      latest.cancel();
      current = undefined;
      return;
    }
    requireLocal(uri);
    const signal = latest.start();
    current = undefined;
    try {
      if (type === "ready") {
        if (input.kind === "pdf") {
          document = undefined;
          const data = await paper(uri, signal);
          signal.throwIfAborted();
          document = {
            project: data.project,
            verify: data.verify,
            document: data.document,
            targets: data.targets,
          };
          project = data.project;
          await send("paper", id, { data: data.data });
          return;
        }
        approved = input.kind !== "svg";
        if (input.kind === "tex") {
          project = input.project;
          initial = input.draft;
        } else {
          const decoded = await run<Draft>(
            { op: "decode", path: uri.fsPath },
            signal,
          );
          signal.throwIfAborted();
          initial = decoded;
        }
        signal.throwIfAborted();
        await send("edit", id, { draft: initial, imported: !approved });
        if (approved) await preview(id, initial, false, signal);
      } else if (type === "hit" && document) {
        if (
          !Number.isSafeInteger(m.page) ||
          m.page < 1 ||
          !Number.isFinite(m.x) ||
          !Number.isFinite(m.y)
        )
          return;
        await document.verify();
        const hit = await run<Hit>(
          {
            op: "hit",
            document: document.document,
            point: { page: m.page, x: m.x, y: m.y, reverse: true },
            choose: m.open,
          },
          signal,
        );
        let target;
        if (hit && "choose" in hit) {
          const { file, line } = hit.choose;
          const matches = document.targets.filter(
            (t) => t.file === file && t.line <= line && t.endLine >= line,
          );
          if (matches.length) {
            const option = await vscode.window.showQuickPick(
              matches.map((t) => ({
                label: t.source.replace(/\s+/g, " "),
                value: t,
              })),
              { title: "Choose the equation on this line" },
            );
            signal.throwIfAborted();
            target = option?.value;
          }
        } else if (hit) {
          target = document.targets.find((t) => t.id === hit.targetID);
        }
        if (!target) {
          await send("miss", id);
          return;
        }
        initial = defaultDraft(target);
        await send("target", id, { draft: initial, anchor: hit, open: m.open });
        await preview(id, initial, false, signal);
      } else if (type === "render" && initial) {
        if (
          typeof m.source !== "string" ||
          typeof m.color !== "string" ||
          !Number.isFinite(m.size)
        )
          return;
        if (m.authorize === true) approved = true;
        await preview(
          id,
          { ...initial, source: m.source, fontSize: m.size, color: m.color },
          m.useColor === true,
          signal,
        );
      }
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }
  const subscription = view.onDidReceiveMessage((m: Message) => {
    receive(m).catch((error) => {
      if (error instanceof vscode.CancellationError) panel.dispose();
      else
        void send("error", m.id, {
          message: error instanceof Error ? error.message : String(error),
        });
    });
  });
  panel.onDidDispose(() => {
    latest.cancel();
    subscription.dispose();
  });
  const media = view.asWebviewUri(asset("media")).toString();
  const pdf = view.asWebviewUri(asset("dist/pdfjs")).toString();
  view.html = readFileSync(asset("media/panel.html").fsPath, "utf8")
    .replaceAll("{{csp}}", view.cspSource)
    .replaceAll("{{media}}", media)
    .replaceAll("{{pdf}}", pdf)
    .replaceAll("{{kind}}", input.kind);
}
