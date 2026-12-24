# FerMatter for VS Code

Turn a formula in your paper into an editable SVG for slides. Work in the same local TeX folder you already use. No project registration, FerMatter Desktop installation or account is required.

## From TeX

1. Open your paper folder in desktop VS Code.
2. Place the cursor in a formula or select an expression.
3. Right-click and choose **FerMatter: Edit Equation**, **Copy Equation as SVG** or **Export Equation as SVG…**.

Edit a presentation copy in the preview, change its size or color, then drag the preview, copy it or export a file. Your manuscript stays unchanged. To help FerMatter find a main file from a chapter, use a standard `% !TeX root = ../main.tex` comment. A root picker appears when automatic detection is inconclusive.

## From a PDF

1. Build the paper with SyncTeX enabled, for example `latexmk -pdf -synctex=1 main.tex`.
2. Run **FerMatter: Open Equation PDF** from the TeX editor or right-click the PDF in Explorer. **Open With… → FerMatter Equation PDF** also works. Your default PDF viewer stays in place.
3. Hover over a formula until it is ready to drag, or click it to edit. When several formulas share a source line, select one from the list.

Keep the `.pdf` and its matching `.synctex.gz` or `.synctex` together. Save and rebuild after changing the paper, then refresh the preview. If SyncTeX cannot identify a formula, use the TeX editor. Rotated pages and PDFs without matching source files are unsupported.

## Re-edit an SVG

Right-click a FerMatter SVG in Explorer and choose **FerMatter: Re-edit SVG**. Review its embedded template and source before pressing **Render**. Export a new copy when finished.

- Editable SVGs contain the formula and the main TeX preamble, potentially including comments and author information. Review them before sharing.
- Keep the original SVG. Other applications can discard the metadata. External inputs, packages or fonts may still be needed. The extension never follows project paths from the SVG. For local dependencies, select the formula in the original TeX workspace.
- Drag support depends on the destination application. If a drop fails, try **Copy SVG** or insert the exported file. Linux copies SVG markup.

## Requirements

- Desktop VS Code 1.105 or newer, a local trusted workspace and a VSIX built for your OS and CPU.
- Local LaTeX tools and project packages. See the [rendering requirements](https://fermatter.github.io/guide/requirements/#rendering-tools). Rendering uses latexmk with project settings or pdfLaTeX. Standard TeX program comments can select pdfLaTeX, XeLaTeX or LuaLaTeX.
- Only open trusted papers. Previews compile in a temporary copy, including relevant unsaved buffers. TeX and latexmk configuration execute locally and can access files. Hovering over a matched PDF formula prepares its preview.
