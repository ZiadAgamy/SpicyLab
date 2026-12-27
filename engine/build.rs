//! Compiles the vendored libopus into a static library so the app has one
//! code path and no pkg-config or system package to find at build time.

use std::path::PathBuf;

fn main() {
    let opus = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("vendor/opus");
    let mut build = cc::Build::new();
    build
        .include(opus.join("include"))
        .include(opus.join("src"))
        .include(opus.join("celt"))
        .include(opus.join("silk"))
        .include(opus.join("silk/float"))
        .define("OPUS_BUILD", None)
        .define("FLOAT", None)
        .warnings(false)
        .flag_if_supported("-std=c99");

    // libopus needs a stack-allocation macro the compiler actually has: C99
    // variable-length arrays elsewhere, alloca under MSVC, which has no VLAs.
    // Without this its silk sources do not compile on Windows at all.
    let msvc = std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc");
    if msvc {
        build.define("USE_ALLOCA", None);
    } else {
        build.define("VAR_ARRAYS", None);
    }

    // The demo tools are programs, not library sources.
    let skip = ["opus_demo.c", "opus_compare.c", "repacketizer_demo.c"];
    let mut files = Vec::new();
    for dir in ["src", "celt", "silk", "silk/float"] {
        let entries = std::fs::read_dir(opus.join(dir))
            .unwrap_or_else(|e| panic!("cannot read vendor/opus/{dir}: {e}"));
        for entry in entries {
            let path = entry.expect("dir entry").path();
            if path.extension().and_then(|e| e.to_str()) != Some("c") {
                continue;
            }
            let name = path.file_name().unwrap().to_string_lossy().to_string();
            if skip.contains(&name.as_str()) {
                continue;
            }
            files.push(path);
        }
    }
    println!("cargo:warning=compiling libopus from {} sources", files.len());
    build.files(&files).compile("opus");
    println!("cargo:rerun-if-changed=vendor/opus");
}
