//! Generated protobuf types (see `build.rs`).

#![allow(clippy::all, clippy::pedantic, missing_docs)]

pub mod rustplus {
    include!(concat!(env!("OUT_DIR"), "/rustplus.rs"));
}

pub mod mcs {
    include!(concat!(env!("OUT_DIR"), "/mcs_proto.rs"));
}

pub mod checkin {
    include!(concat!(env!("OUT_DIR"), "/checkin_proto.rs"));
}
