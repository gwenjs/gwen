//! Docs below the export surface name its exports as plain code, never as links.

use std::fs;
use std::path::Path;

fn read(relative: &str) -> Result<String, String> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(relative);
    fs::read_to_string(&path).map_err(|err| format!("{}: {err}", path.display()))
}

#[test]
fn physics_and_buffer_docs_name_exports_as_plain_code() -> Result<(), String> {
    for file in ["src/physics3d/pathfinding.rs", "src/shared_buffer.rs"] {
        let text = read(file)?;
        for needle in ["[`Engine::", "[`crate::bindings"] {
            let hits: Vec<usize> = text
                .lines()
                .enumerate()
                .filter(|(_, line)| line.contains(needle))
                .map(|(index, _)| index + 1)
                .collect();
            assert_eq!(hits, Vec::<usize>::new(), "{file} holds {needle}");
        }
    }
    let wanted = [
        (
            "src/physics3d/pathfinding.rs",
            "`Engine::physics3d_init_navgrid_3d`",
        ),
        (
            "src/physics3d/pathfinding.rs",
            "`Engine::physics3d_find_path_3d`",
        ),
        (
            "src/physics3d/pathfinding.rs",
            "`Engine::physics3d_get_path_buffer_ptr_3d`",
        ),
        ("src/shared_buffer.rs", "`Engine::alloc_shared_buffer`"),
    ];
    let mut missing = Vec::new();
    for (file, name) in wanted {
        if !read(file)?.contains(name) {
            missing.push(format!("{file}: {name}"));
        }
    }
    assert_eq!(missing, Vec::<String>::new());
    Ok(())
}
