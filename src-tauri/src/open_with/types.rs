// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct AssociatedProgram {
    pub name: String,
    pub path: String,
    pub icon: Option<String>,
    pub is_default: bool,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct OpenWithResult {
    pub success: bool,
    pub error: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct GetAssociatedProgramsResult {
    pub success: bool,
    pub recommended_programs: Vec<AssociatedProgram>,
    pub other_programs: Vec<AssociatedProgram>,
    pub default_program: Option<AssociatedProgram>,
    pub error: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ShellContextMenuItem {
    pub id: u32,
    pub name: String,
    pub verb: Option<String>,
    pub icon: Option<String>,
    pub children: Option<Vec<ShellContextMenuItem>>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct GetShellContextMenuResult {
    pub success: bool,
    pub items: Vec<ShellContextMenuItem>,
    pub error: Option<String>,
}

/// A displayed shell command's numeric ID can change whenever Windows rebuilds
/// a menu. Resolve its full caption path in the *current* tree, requiring one
/// unambiguous leaf and the same canonical verb when one was supplied.
pub fn resolve_shell_command_id(
    items: &[ShellContextMenuItem],
    command_path: &[String],
    command_verb: Option<&str>,
) -> Option<u32> {
    fn collect(
        items: &[ShellContextMenuItem],
        path: &[String],
        verb: Option<&str>,
        matches: &mut Vec<u32>,
    ) {
        let Some((name, remaining)) = path.split_first() else {
            return;
        };
        for item in items.iter().filter(|item| item.name == *name) {
            if remaining.is_empty() {
                if item.id > 0
                    && item
                        .children
                        .as_ref()
                        .is_none_or(|children| children.is_empty())
                    && verb.is_none_or(|verb| item.verb.as_deref() == Some(verb))
                {
                    matches.push(item.id);
                }
            } else if let Some(children) = &item.children {
                collect(children, remaining, verb, matches);
            }
        }
    }
    let mut matches = Vec::new();
    collect(items, command_path, command_verb, &mut matches);
    if matches.len() == 1 {
        Some(matches[0])
    } else {
        None
    }
}

#[cfg(test)]
mod shell_command_resolution_tests {
    use super::*;

    fn item(
        name: &str,
        id: u32,
        verb: Option<&str>,
        children: Option<Vec<ShellContextMenuItem>>,
    ) -> ShellContextMenuItem {
        ShellContextMenuItem {
            id,
            name: name.into(),
            verb: verb.map(str::to_owned),
            icon: None,
            children,
        }
    }
    fn path(names: &[&str]) -> Vec<String> {
        names.iter().map(|name| (*name).into()).collect()
    }

    #[test]
    fn resolves_current_id_after_another_extension_inserts_commands() {
        let items = vec![
            item("Other", 7, None, None),
            item("Wanted", 23, Some("wanted"), None),
        ];
        assert_eq!(
            resolve_shell_command_id(&items, &path(&["Wanted"]), Some("wanted")),
            Some(23)
        );
    }
    #[test]
    fn resolves_full_submenu_path_not_a_same_named_leaf_in_another_extension() {
        let items = vec![
            item("First", 0, None, Some(vec![item("Hash", 2, None, None)])),
            item(
                "7-Zip",
                0,
                None,
                Some(vec![item(
                    "Advanced",
                    0,
                    None,
                    Some(vec![item("Hash", 57, None, None)]),
                )]),
            ),
        ];
        assert_eq!(
            resolve_shell_command_id(&items, &path(&["7-Zip", "Advanced", "Hash"]), None),
            Some(57)
        );
    }
    #[test]
    fn does_not_invoke_a_removed_command_or_reuse_its_old_id() {
        let items = vec![item("Different command", 7, None, None)];
        assert_eq!(
            resolve_shell_command_id(&items, &path(&["Removed"]), None),
            None
        );
    }
    #[test]
    fn rejects_changed_verbs_and_ambiguous_caption_paths() {
        let items = vec![
            item("Wanted", 1, Some("new-verb"), None),
            item("Duplicate", 2, None, None),
            item("Duplicate", 3, None, None),
        ];
        assert_eq!(
            resolve_shell_command_id(&items, &path(&["Wanted"]), Some("old-verb")),
            None
        );
        assert_eq!(
            resolve_shell_command_id(&items, &path(&["Duplicate"]), None),
            None
        );
    }
    #[test]
    fn rejects_empty_paths_submenus_and_zero_id_leaves() {
        let items = vec![
            item("Parent", 1, None, Some(vec![item("Child", 2, None, None)])),
            item("Invalid", 0, None, None),
        ];
        assert_eq!(resolve_shell_command_id(&items, &[], None), None);
        assert_eq!(
            resolve_shell_command_id(&items, &path(&["Parent"]), None),
            None
        );
        assert_eq!(
            resolve_shell_command_id(&items, &path(&["Invalid"]), None),
            None
        );
    }
}
