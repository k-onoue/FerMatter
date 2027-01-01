# VS Code extension

[Usage and requirements](../../vscode-extension/README.md) · [Development prerequisites](../development.md)

## Build from the repository root

Use Node, the native Rust toolchain and the Tauri build prerequisites for the target machine. Put Cargo and the TeX tools on PATH.

```sh
npm --prefix vscode-extension ci
npm --prefix vscode-extension test
npm --prefix vscode-extension run package
```

- Install the matching `vscode-extension/build/fermatter-<platform>-<arch>.vsix` via **Extensions → … → Install from VSIX…**.
- The package includes PDF.js and the local Rust worker. Platform builds must run on the matching OS and CPU.
- Tests require real LaTeX, SyncTeX, Ghostscript and PDF conversion tools. They build a temporary copy of `examples/demo-paper`.
- To smoke-test the extension host, open a temporary copy of that sample containing a fresh `main.pdf` and SyncTeX output with VS Code's `--extensionDevelopmentPath` set to the absolute extension folder and `--extensionTestsPath` set to its `test/host.cjs`. Use a disposable profile.
- Check drag and clipboard in the target slide application on each OS. Confirm that a saved SVG opens in both editors and that imported source waits for explicit rendering.

## Architecture

- The host resolves the TeX entry point, checks PDF freshness, owns temporary SVGs and prompts for export paths. Webviews receive rendered previews and PDF bytes. Workspace files are outside their local resource roots.
- `desktop-app/src-tauri/examples/fermatter-vscode.rs` runs one JSON request over stdio. Closing stdin cancels the compiler process group. The worker uses `editor_bridge.rs` and the shared scanner, SyncTeX, renderer, [SVG recipes](svg-recipes.md) and native clipboard.
- Each render uses temporary storage. No project identity, history, desktop settings or source edits are saved. Imported SVG templates run in isolation only after explicit confirmation.
- The packaging tool uses an override for minimatch to avoid vulnerable transitive versions. Verify VSIX contents when updating vsce.
