import * as vscode from "vscode";
import {
  cleanup,
  copy,
  defaultDraft,
  pdfFor,
  pick,
  render,
  requireLocal,
  resolveProject,
  save,
  showError,
} from "./actions";
import { attach } from "./panel";
import { normalize, selection } from "./project";
import { Latest, run, type Equation } from "./worker";

export function activate(context: vscode.ExtensionContext) {
  const jobs = new Latest();
  context.subscriptions.push({ dispose: () => jobs.cancel() });
  const command = (
    name: string,
    handler: (uri?: vscode.Uri) => Promise<void>,
  ) => {
    context.subscriptions.push(
      vscode.commands.registerCommand("fermatter." + name, (uri?: vscode.Uri) =>
        handler(uri).catch(showError),
      ),
    );
  };
  for (const [kind, viewType] of [
    ["pdf", "fermatter.pdfPreview"],
    ["svg", "fermatter.svgEditor"],
  ] as const) {
    context.subscriptions.push(
      vscode.window.registerCustomEditorProvider(
        viewType,
        {
          openCustomDocument(uri: vscode.Uri) {
            requireLocal(uri);
            return { uri, dispose() {} };
          },
          resolveCustomEditor(
            doc: vscode.CustomDocument,
            panel: vscode.WebviewPanel,
          ) {
            attach(context, panel, doc.uri, { kind });
          },
        },
        { webviewOptions: { retainContextWhenHidden: true } },
      ),
    );
    command(kind === "pdf" ? "pdf" : "reopen", async (uri) => {
      uri ??= vscode.window.activeTextEditor?.document.uri;
      if (uri?.fsPath.endsWith(".tex") && kind === "pdf")
        uri = await pdfFor(uri);
      if (!uri?.fsPath.endsWith("." + kind)) uri = await pick(kind);
      requireLocal(uri);
      await vscode.commands.executeCommand(
        "vscode.openWith",
        uri,
        viewType,
        vscode.ViewColumn.Beside,
      );
    });
  }
  for (const action of ["edit", "copy", "export"]) {
    command(action, async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor?.document.fileName.endsWith(".tex"))
        throw new Error("Open a local .tex file first.");
      const { document, selection: range } = editor;
      requireLocal(document.uri);
      const signal = jobs.start();
      const text = normalize(document.getText());
      const item = range.isEmpty
        ? await run<Equation>(
            {
              op: "cursor",
              text,
              offset: normalize(
                document.getText(
                  new vscode.Range(
                    0,
                    0,
                    range.active.line,
                    range.active.character,
                  ),
                ),
              ).length,
            },
            signal,
          )
        : selection(normalize(document.getText(range)));
      const draft = defaultDraft(item);
      const project = await resolveProject(document.uri, signal);
      signal.throwIfAborted();
      if (action === "edit") {
        const panel = vscode.window.createWebviewPanel(
          "fermatter.edit",
          "Edit Equation",
          vscode.ViewColumn.Beside,
          { retainContextWhenHidden: true },
        );
        attach(context, panel, document.uri, { kind: "tex", project, draft });
        return;
      }
      const art = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: "Rendering equation…",
          cancellable: true,
        },
        async (_, token) => {
          const listener = token.onCancellationRequested(() => {
            if (!signal.aborted) jobs.cancel();
          });
          try {
            return await render(project, draft, false, signal);
          } finally {
            listener.dispose();
          }
        },
      );
      signal.throwIfAborted();
      const message =
        action === "copy" ? await copy(art) : await save(art, document.uri);
      if (message)
        vscode.window.setStatusBarMessage("FerMatter · " + message, 3000);
    });
  }
}
export function deactivate() {
  return cleanup();
}
