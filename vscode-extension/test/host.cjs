// Run only in a clean VS Code Extension Development Host with the demo-paper fixture.
const assert = require("node:assert/strict");
const vscode = require("vscode");
const path = require("node:path");
const fs = require("node:fs/promises");
const os = require("node:os");
const { setTimeout: delay } = require("node:timers/promises");

exports.run = async () => {
  const demo = vscode.workspace.workspaceFolders[0].uri;
  const example = vscode.Uri.joinPath(demo, "sections", "model.tex");
  const doc = await vscode.workspace.openTextDocument(example);
  const editor = await vscode.window.showTextDocument(doc);
  const position = doc.positionAt(doc.getText().indexOf("s(t) = s_0"));
  editor.selection = new vscode.Selection(position, position);
  const ext = vscode.extensions.getExtension("fermatter.fermatter");
  assert(ext, "FerMatter must be installed");
  await ext.activate();
  const commands = await vscode.commands.getCommands();
  for (const c of ["edit", "copy", "export", "pdf", "reopen"])
    assert(commands.includes("fermatter." + c));
  async function opened(name) {
    for (let i = 0; i < 60; i++) {
      const tabs = vscode.window.tabGroups.all.flatMap((group) => group.tabs);
      if (tabs.some((tab) => tab.input?.viewType?.endsWith(name))) return;
      await delay(100);
    }
    throw new Error("Missing " + name + " tab");
  }
  await vscode.commands.executeCommand("fermatter.edit");
  await opened("fermatter.edit");
  console.log("Opened the TeX equation editor.");
  await delay(3000);
  await vscode.commands.executeCommand(
    "fermatter.pdf",
    vscode.Uri.file(path.join(demo.fsPath, "main.pdf")),
  );
  await opened("fermatter.pdfPreview");
  console.log("Opened the PDF preview.");
  await delay(3000);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "fermatter-host-"));
  try {
    const { run } = require(path.join(ext.extensionPath, "dist/worker.js"));
    const svg = await run({
      op: "render",
      root: demo.fsPath,
      main: "main.tex",
      engine: "project",
      draft: {
        kind: "block",
        source: "x^2",
        fontSize: 28,
        color: "#2355cc",
        exportFormat: "svg",
      },
      useColor: true,
      buffers: {},
    });
    const file = path.join(dir, "sample.svg");
    await fs.writeFile(file, svg);
    await vscode.commands.executeCommand(
      "fermatter.reopen",
      vscode.Uri.file(file),
    );
    await opened("fermatter.svgEditor");
    console.log("Opened the SVG re-editor.");
    await delay(3000);
    assert(!doc.isDirty);
    assert.equal(await fs.readFile(file, "utf8"), svg);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
};
