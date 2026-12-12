// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

#[path = "../src/shell_reveal_bridge.rs"]
mod shell_reveal_bridge;

fn main() {
    if std::env::args().nth(1).as_deref() == Some("--probe-file") {
        probe_file();
        return;
    }
    let folder = std::env::args().nth(1).expect("folder");
    println!("Registering temporary reveal adapter for {folder}");
    match shell_reveal_bridge::receive_selection(
        std::path::Path::new(&folder),
        std::time::Duration::from_secs(10),
        |paths| {
            println!("{}", serde_json::to_string(paths).unwrap());
            Ok(())
        },
    ) {
        Ok(()) => (),
        Err(error) => panic!("Reveal adapter failed: {error}"),
    }
}

// Read-only diagnostic on an existing file. No registry changes, real Sigma
// launches, or fixture writes in the user's folder are required.
fn probe_file() {
    use std::{
        path::PathBuf,
        process::{Command, Stdio},
        ptr, thread,
        time::{Duration, Instant},
    };
    use windows::{
        core::{PCWSTR, VARIANT},
        Win32::{
            System::{Com::*, Variant::InitVariantFromBuffer},
            UI::Shell::*,
        },
    };
    let target = PathBuf::from(
        std::env::args()
            .nth(2)
            .expect("existing file")
            .replace('/', "\\"),
    );
    assert!(target.is_file());
    let folder = target.parent().unwrap();
    let mode = std::env::args().nth(3).unwrap_or_else(|| "telegram".into());
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok().unwrap();
        let shell: IShellWindows = CoCreateInstance(&ShellWindows, None, CLSCTX_ALL).unwrap();
        let desktop = SHGetDesktopFolder().unwrap();
        let mut parent_path = folder.to_string_lossy().encode_utf16().collect::<Vec<_>>();
        parent_path.extend(['\\' as u16, 0]);
        let mut parent = ptr::null_mut();
        desktop
            .ParseDisplayName(
                None,
                None,
                PCWSTR(parent_path.as_ptr()),
                None,
                &mut parent,
                ptr::null_mut(),
            )
            .unwrap();
        let plain_path = folder
            .to_string_lossy()
            .encode_utf16()
            .chain([0])
            .collect::<Vec<_>>();
        let mut plain_parent = ptr::null_mut();
        SHParseDisplayName(
            PCWSTR(plain_path.as_ptr()),
            None,
            &mut plain_parent,
            0,
            None,
        )
        .unwrap();
        println!(
            "Parent PIDLs equal: {}",
            ILIsEqual(parent, plain_parent).as_bool()
        );
        let location = InitVariantFromBuffer(parent as _, ILGetSize(Some(parent))).unwrap();
        let plain_location =
            InitVariantFromBuffer(plain_parent as _, ILGetSize(Some(plain_parent))).unwrap();
        let mut adapter = Command::new(std::env::current_exe().unwrap())
            .arg(folder)
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let started = Instant::now();
        let ready = loop {
            let mut window = 0;
            if shell
                .FindWindowSW(
                    &location,
                    &VARIANT::new(),
                    SWC_BROWSER,
                    &mut window,
                    SWFO_NEEDDISPATCH,
                )
                .is_ok()
            {
                break true;
            }
            if started.elapsed() > Duration::from_secs(2) {
                break false;
            }
            thread::sleep(Duration::from_millis(5));
        };
        if !ready {
            let mut window = 0;
            println!(
                "Find adapter by plain parent: {:?}",
                shell.FindWindowSW(
                    &plain_location,
                    &VARIANT::new(),
                    SWC_BROWSER,
                    &mut window,
                    SWFO_NEEDDISPATCH
                )
            );
            let _ = adapter.kill();
            let output = adapter.wait_with_output().unwrap();
            println!("{}", String::from_utf8_lossy(&output.stdout));
            panic!("The real parent PIDL did not match the registered adapter");
        }
        let path = target
            .to_string_lossy()
            .encode_utf16()
            .chain([0])
            .collect::<Vec<_>>();
        let mut item = ptr::null_mut();
        let started = Instant::now();
        let result = match mode.as_str() {
            "telegram" => {
                item = ILCreateFromPathW(PCWSTR(path.as_ptr()));
                assert!(!item.is_null());
                SHOpenFolderAndSelectItems(item, None, 0)
            }
            "electron" => {
                desktop
                    .ParseDisplayName(
                        None,
                        None,
                        PCWSTR(path.as_ptr()),
                        None,
                        &mut item,
                        ptr::null_mut(),
                    )
                    .unwrap();
                SHOpenFolderAndSelectItems(parent, Some(&[item.cast_const()]), 0)
            }
            _ => panic!("Use telegram or electron"),
        };
        println!(
            "{mode}: result={result:?}, elapsed={}ms",
            started.elapsed().as_millis()
        );
        CoTaskMemFree(Some(item as _));
        CoTaskMemFree(Some(parent as _));
        CoTaskMemFree(Some(plain_parent as _));
        let output = adapter.wait_with_output().unwrap();
        println!("{}", String::from_utf8_lossy(&output.stdout));
        assert!(output.status.success());
        let received = String::from_utf8_lossy(&output.stdout)
            .lines()
            .filter_map(|line| serde_json::from_str::<Vec<PathBuf>>(line).ok())
            .any(|paths| paths.contains(&target));
        assert!(
            received,
            "Exact target was not delivered by the real shell API"
        );
        result.unwrap();
        CoUninitialize();
    }
}
