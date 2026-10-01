//! Resolve native paths or validate paths inside a WASI capability filesystem.
#[cfg(not(target_os = "wasi"))]
pub use std::fs::canonicalize;

#[cfg(target_os = "wasi")]
pub fn canonicalize(path: &std::path::Path) -> anyhow::Result<std::path::PathBuf> {
    use std::path::{Component, PathBuf};
    anyhow::ensure!(path.is_absolute(), "WASI source paths must be absolute");
    let mut result = PathBuf::from("/");
    for component in path.components() {
        match component {
            Component::RootDir | Component::CurDir => {}
            Component::Normal(name) => {
                result.push(name);
                anyhow::ensure!(
                    !std::fs::symlink_metadata(&result)?.is_symlink(),
                    "WASI source paths cannot contain symlinks"
                );
            }
            _ => anyhow::bail!("WASI source paths cannot contain parent traversal"),
        }
    }
    Ok(result)
}
