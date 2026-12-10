//! Keep platform adaptation separate from graph policy and projection.
#[cfg(not(target_os = "wasi"))]
pub use std::{fs::canonicalize, process::id as process_id};

#[cfg(target_os = "wasi")]
pub use linkrange::filesystem::{canonicalize, process_id};
