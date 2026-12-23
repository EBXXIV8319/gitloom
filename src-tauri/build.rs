use std::{collections::BTreeMap, fs, path::Path};

fn write_changed(path: std::path::PathBuf, data: impl AsRef<[u8]>) {
    if fs::read(&path).ok().as_deref() != Some(data.as_ref()) {
        fs::write(path, data).unwrap();
    }
}

// Generate a second module tree from static UI strings only. Repository data never passes through this step.
fn main() {
    println!("cargo:rerun-if-changed=en.json");
    println!("cargo:rerun-if-changed=../public");
    let messages = fs::read_to_string("en.json").unwrap();
    let english: BTreeMap<String, String> = serde_json::from_str(&messages).unwrap();
    let words = regex::Regex::new("[一-龥][一-龥，。！？、：；「」…（）]*").unwrap();
    let root = Path::new("../public");
    let out = root.join("en");
    fs::create_dir_all(&out).unwrap();
    for entry in fs::read_dir(root).unwrap() {
        let path = entry.unwrap().path();
        let name = path.file_name().unwrap().to_str().unwrap();
        if !name.ends_with(".js") || matches!(name, "start.js" | "messages.js") {
            continue;
        }
        let src = fs::read_to_string(&path).unwrap();
        let en = words.replace_all(&src, |m: &regex::Captures| {
            let text = english
                .get(&m[0])
                .unwrap_or_else(|| panic!("Missing translation in {name}: {}", &m[0]));
            assert!(
                !text.contains(['\'', '"', '`', '\\', '\n', '$', '<', '>']),
                "Unsafe translation: {text}"
            );
            text.clone()
        });
        write_changed(out.join(name), en.as_bytes());
    }
    write_changed(
        root.join("messages.js"),
        format!(
            "export const version='{}',messages={messages}",
            env!("CARGO_PKG_VERSION")
        ),
    );
    tauri_build::build();
}
