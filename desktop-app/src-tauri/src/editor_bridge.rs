//! Local stdio worker API. No Tauri commands, user settings, project registration or resident process.
use crate::{
    compiler::{self, Cancellation},
    export,
    files::*,
    instant, native, roundtrip, scan,
    storage::Storage,
};
use serde_json::{json, Value};
use std::{fs, path::Path};

#[derive(Clone, Default)]
pub struct Job(Cancellation);

impl Job {
    pub fn cancel(&self) {
        self.0.cancel();
    }

    pub fn execute(&self, input: &Value) -> Result<Value> {
        let c = &self.0;
        c.check()?;
        match string(input, "op") {
            "cursor" => {
                // Scan only the open buffer, including unsaved edits. No includes are read.
                let temp = tempfile::tempdir().map_err(err)?;
                let root = temp.path();
                let text = string(input, "text");
                fs::write(root.join("buffer.tex"), text).map_err(err)?;
                fs::write(root.join("main.tex"), r"\begin{document}").map_err(err)?;
                let full = scan::re(r"\\begin\s*\{document\}").is_match(&scan::uncomment(text));
                let scan = scan::extract_checked(
                    root,
                    if full { "buffer.tex" } else { "main.tex" },
                    (!full).then_some("buffer.tex"),
                    &|| c.check(),
                )?;
                let offset = input["offset"].as_u64().ok_or("Missing cursor position.")?;
                let cards = scan["cards"].as_array().unwrap();
                let card = cards
                    .iter()
                    .find(|item| {
                        item["startUTF16"].as_u64() <= Some(offset)
                            && item["endUTF16"].as_u64() > Some(offset)
                    })
                    .or_else(|| cards.iter().find(|item| item["endUTF16"] == offset))
                    .ok_or("Place the cursor in a formula or select some LaTeX first.")?;
                Ok(json!({"source":card["tex"],"kind":card["kind"]}))
            }
            "scan" => {
                let data = scan::extract_checked(
                    Path::new(string(input, "root")),
                    string(input, "main"),
                    None,
                    &|| c.check(),
                )?;
                let targets: Vec<_> = data["cards"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|t| {
                        json!({"id":t["id"],"kind":t["kind"],"source":t["tex"],"file":t["file"],
                        "line":t["line"],"endLine":t["endLine"]})
                    })
                    .collect();
                Ok(json!({"targets":targets,"files":data["files"]}))
            }
            "hit" => {
                let doc = &input["document"];
                let point = &input["point"];
                let anchor = compiler::drag_target(doc, point, c)?;
                if anchor.is_null() && input["choose"] == true {
                    // SyncTeX may only identify a line. Never guess which formula to export.
                    let location = compiler::navigate(
                        doc,
                        &json!({"reverse":true, "page":point["page"],"x":point["x"],"y":point["y"]}),
                        c,
                    )?;
                    return Ok(json!({"choose":location}));
                }
                Ok(anchor)
            }
            "render" => render(input, c),
            "decode" => {
                let svg = roundtrip::read_svg(Path::new(string(input, "path")))?;
                let recipe = roundtrip::decode(&svg)?;
                if recipe["draft"]["template"]["format"] != "latex" {
                    return Err("This extension supports LaTeX SVGs. Open Typst artwork in FerMatter Desktop.".into());
                }
                Ok(recipe["draft"].clone())
            }
            "copy" => {
                let path = Path::new(string(input, "path"));
                roundtrip::decode(&roundtrip::read_svg(path)?)?;
                native::clipboard(&[path.to_owned()])?;
                Ok(Value::Null)
            }
            _ => Err("Unknown editor operation.".into()),
        }
    }
}

fn render(input: &Value, c: &Cancellation) -> Result<Value> {
    let temp = tempfile::tempdir().map_err(err)?;
    let store = Storage::new(temp.path().join("scratch"), temp.path().join("legacy"))?;
    let cache = store.home.join("Instant/Cache");
    fs::create_dir_all(&cache).map_err(err)?;
    let stage = temp.path().join("source");
    let mut draft = input["draft"].clone();
    let engine;
    if let Some(root) = input["root"].as_str() {
        let main = string(input, "main");
        snapshot_checked(Path::new(root), &stage, &input["buffers"], &|| c.check())?;
        let text = read(&safe(&stage, main)?)?;
        let mark = scan::re(r"\\begin\s*\{document\}")
            .find(&scan::uncomment(&text))
            .ok_or("Choose a main TeX file containing \\begin{document}.")?
            .start();
        if mark >= 1_000_000 {
            return Err("The LaTeX preamble is too large to embed in an editable SVG.".into());
        }
        engine = string(input, "engine").to_owned();
        let project = json!({"format":"latex","main":main,"engine":engine});
        draft["template"] = roundtrip::fallback_template(&project, &stage);
    } else {
        // Imported SVGs are explicitly rendered in isolation. Never use embedded file paths.
        fs::create_dir(&stage).map_err(err)?;
        engine = string(&draft["template"], "compiler").to_owned();
    }
    instant::validate(&draft)?;
    if draft["template"]["format"] != "latex" || string(&draft, "source").trim().is_empty() {
        return Err("Enter a LaTeX equation.".into());
    }
    let template = string(&draft["template"], "source");
    let mark = scan::re(r"\\begin\s*\{document\}")
        .find(&scan::uncomment(template))
        .ok_or("Invalid LaTeX preamble.")?
        .start();
    let mut card = json!({"id":"editor","tex":draft["source"],"kind":draft["kind"]});
    if input["useColor"] == true {
        card["instantColor"] = json!(&string(&draft, "color")[1..]);
    }
    // The source has already been snapshotted with the editor's unsaved buffers.
    let mut rendered = Value::Null;
    compiler::render_tex_group(
        &stage.canonicalize().map_err(err)?,
        &cache,
        &engine,
        &template[..mark],
        &[(card, cache.join("equation"))],
        c,
        &mut |result| rendered = result,
    )?;
    c.check()?;
    if rendered["status"] != "ready" {
        return Err(string(&rendered, "error").into());
    }
    rendered["restoreMetadata"] = roundtrip::recipe(&draft, Value::Null);
    let path = export::image_file(
        &store,
        &rendered,
        "svg",
        draft["fontSize"].as_f64().unwrap(),
        &store.home.join("Instant/Exports"),
    )?;
    c.check()?;
    Ok(json!(roundtrip::read_svg(&path)?))
}
