const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const {
  readFile,
  writeFile,
  cp,
  mkdtemp,
  rm,
  readdir,
  mkdir,
  utimes,
} = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { run, Latest } = require("../dist/worker");
const {
  candidates,
  projectFor,
  selection,
  checkBuild,
  syncFile,
  normalize,
} = require("../dist/project");

const fixture = path.resolve(__dirname, "../../examples/demo-paper");
async function copy(t) {
  const dir = await mkdtemp(path.join(tmpdir(), "FerMatter test "));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await cp(fixture, dir, { recursive: true });
  return dir;
}

test("TeX root, magic comments and workspace boundaries", async (t) => {
  const root = await copy(t);
  const main = path.join(root, "main.tex");
  const chapter = path.join(root, "sections/model.tex");
  assert.deepEqual(await candidates(chapter, root, {}), [main]);
  assert.deepEqual(
    await candidates(chapter, root, { [chapter]: "% !TeX root = ../main.tex" }),
    [main],
  );
  await assert.rejects(
    candidates(chapter, root, { [chapter]: "% !TeX root = ../../secret.tex" }),
    /outside/,
  );
  assert.equal((await projectFor(main, {}, root)).engine, "project");
  assert.equal(
    (
      await projectFor(
        main,
        { [main]: "% !TEX program = XeLaTeX\n\\begin{document}" },
        root,
      )
    ).engine,
    "xelatex",
  );
  assert.equal(selection(" $x^2$ ").kind, "inline");
  assert.equal(selection("$$x$$").kind, "block");
});
test("cursor uses UTF-16 offsets in the current buffer and ignores comments", async () => {
  const text = normalize("日本語😀 % $hidden$\r\nHere is $x+y$.");
  const cursor = (offset) => run({ op: "cursor", text, offset });
  assert.deepEqual(await cursor(text.indexOf("y$")), {
    source: "x+y",
    kind: "inline",
  });
  await assert.rejects(cursor(text.indexOf("hidden")), /cursor/);
  await assert.rejects(cursor(0), /cursor/);
});
test("only editable LaTeX SVGs are accepted", async (t) => {
  const root = await copy(t),
    file = path.join(root, "plain.svg");
  await writeFile(file, '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  await assert.rejects(run({ op: "decode", path: file }), /no editable/);
});
test("SyncTeX artifacts, unsaved edits and stale source checks", async (t) => {
  const root = await copy(t);
  const file = path.join(root, "main.tex"),
    pdf = path.join(root, "main.pdf"),
    sync = path.join(root, "main.synctex.gz");
  await writeFile(pdf, "");
  await assert.rejects(syncFile(pdf), /synctex/);
  await writeFile(sync, "");
  assert.equal(await syncFile(pdf), sync);
  await checkBuild(pdf, sync, [file], {});
  await assert.rejects(
    checkBuild(pdf, sync, [file], { [file]: "new buffer" }),
    /changed/,
  );
  await utimes(file, new Date(), new Date(Date.now() + 5000));
  await assert.rejects(checkBuild(pdf, sync, [file], {}), /changed/);
});
test("superseded jobs are cancelled", async () => {
  const jobs = new Latest();
  const cursor = run({ op: "cursor", text: "$x$", offset: 1 }, jobs.start());
  const next = jobs.start();
  await assert.rejects(cursor, { name: "AbortError" });
  assert.equal(next.aborted, false);
});

test(
  "real LaTeX, SyncTeX hit, dirty preamble and editable SVG round trip",
  { timeout: 120000 },
  async (t) => {
    const root = await copy(t),
      main = "main.tex",
      engine = "project";
    const output = path.join(root, "build");
    await mkdir(output);
    execFileSync(
      "latexmk",
      [
        "-norc",
        "-pdf",
        "-synctex=1",
        "-interaction=nonstopmode",
        "-halt-on-error",
        "-outdir=build",
        main,
      ],
      { cwd: root, stdio: "pipe" },
    );
    const pdfPath = path.join(output, "main.pdf");
    assert.deepEqual(await candidates(pdfPath, root, {}), [
      path.join(root, main),
    ]);
    const scan = await run({ op: "scan", root, main });
    const target = scan.targets.find((t) => t.source.includes("eq:trajectory"));
    const box = execFileSync(
      "synctex",
      [
        "view",
        "-i",
        target.endLine + ":1:" + path.join(root, target.file),
        "-o",
        pdfPath,
      ],
      { cwd: root, encoding: "utf8" },
    );
    const coordinate = (key) =>
      Number(new RegExp("^" + key + ":([.0-9]+)", "m").exec(box)[1]);
    const point = {
      reverse: true,
      page: coordinate("Page"),
      x: coordinate("x") + 4,
      y: coordinate("y"),
    };
    const document = { pdfPath, sourceRoot: root, targets: scan.targets };
    assert.equal(
      (await run({ op: "hit", point, document, choose: false })).targetID,
      target.id,
    );
    document.targets.push({ ...target, id: "same-line" });
    assert.equal(
      await run({ op: "hit", point, document, choose: false }),
      null,
    );
    assert.equal(
      (await run({ op: "hit", point, document, choose: true })).choose.file,
      target.file,
    );
    const before = await readFile(path.join(root, main), "utf8"),
      files = await readdir(root);
    const draft = {
      source: "x \\in \\R + \\slide",
      kind: "block",
      fontSize: 32,
      color: "#2355cc",
      exportFormat: "svg",
    };
    const buffers = {
      [main]: before.replace("\\title", "\\newcommand{\\slide}{y^2}\n\\title"),
    };
    const svg = await run({
      op: "render",
      root,
      main,
      engine,
      draft,
      useColor: true,
      buffers,
    });
    assert.match(svg, /data-tex-font-size/);
    assert.doesNotMatch(svg, /\\input\{sections/);
    assert.deepEqual(await readdir(root), files);
    assert.equal(await readFile(path.join(root, main), "utf8"), before);
    const exported = path.join(output, "test.svg");
    await writeFile(exported, svg);
    const restored = await run({ op: "decode", path: exported });
    assert.equal(restored.source, draft.source);
    assert.equal(restored.color, draft.color);
    assert.equal(restored.fontSize, 32);
    const updated = await run({
      op: "render",
      draft: { ...restored, source: "\\slide+1", fontSize: 20 },
      useColor: true,
      buffers: {},
    });
    assert.match(updated, /ml:recipe/);
    assert.notEqual(updated, svg);
  },
);
