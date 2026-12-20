//! Compiles the protobuf schemas with `protox` (a pure-Rust protobuf
//! compiler), so building Rust++ never needs `protoc` installed.

use std::path::PathBuf;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let protos = ["proto/rustplus.proto", "proto/mcs.proto", "proto/checkin.proto", "proto/android_checkin.proto"];
    for p in &protos {
        println!("cargo:rerun-if-changed={p}");
    }
    let fds = protox::compile(protos, ["proto"])?;
    let out = PathBuf::from(std::env::var("OUT_DIR")?);
    prost_build::Config::new().out_dir(&out).compile_fds(fds)?;
    Ok(())
}
