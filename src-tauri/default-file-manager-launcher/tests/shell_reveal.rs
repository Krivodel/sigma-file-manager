// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

#![cfg(windows)]

use sfm_default_file_manager_common::{
    DEFAULT_FILE_MANAGER_DATA_DIR_NAME, DEFAULT_FILE_MANAGER_LAUNCH_TARGET_FILE_NAME,
};
use std::{
    fs,
    os::windows::io::AsRawHandle,
    path::{Path, PathBuf},
    process::{Child, Command},
    ptr, thread,
    time::{Duration, Instant},
};
use windows::core::{PCWSTR, VARIANT};
use windows::Win32::Foundation::HANDLE;
use windows::Win32::System::Com::*;
use windows::Win32::System::Threading::WaitForInputIdle;
use windows::Win32::System::Variant::InitVariantFromBuffer;
use windows::Win32::UI::Shell::Common::ITEMIDLIST;
use windows::Win32::UI::Shell::*;

struct Apartment;
impl Apartment {
    fn new() -> Self {
        Self::with_model(COINIT_APARTMENTTHREADED)
    }
    fn with_model(model: COINIT) -> Self {
        unsafe {
            CoInitializeEx(None, model).ok().unwrap();
        }
        Self
    }
}
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe {
            CoUninitialize();
        }
    }
}
struct Pidl(*mut ITEMIDLIST);
impl Pidl {
    fn new(path: &Path) -> Self {
        let path = path
            .to_string_lossy()
            .encode_utf16()
            .chain([0])
            .collect::<Vec<_>>();
        let mut pidl = ptr::null_mut();
        unsafe {
            SHParseDisplayName(PCWSTR(path.as_ptr()), None, &mut pidl, 0, None).unwrap();
        }
        Self(pidl)
    }
    fn variant(&self) -> VARIANT {
        unsafe { InitVariantFromBuffer(self.0 as _, ILGetSize(Some(self.0))).unwrap() }
    }
}
impl Drop for Pidl {
    fn drop(&mut self) {
        unsafe {
            CoTaskMemFree(Some(self.0 as _));
        }
    }
}

struct RunningLauncher(Child);
impl Drop for RunningLauncher {
    fn drop(&mut self) {
        // Only terminate this test's child process, never Sigma or Explorer.
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn recorder() -> PathBuf {
    let executable = std::env::current_exe().unwrap();
    let path = executable
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("examples/reveal-args-recorder.exe");
    assert!(
        path.is_file(),
        "Build fixtures first: cargo build -p sigma-file-manager-launcher --examples"
    );
    path
}

fn launcher_executable() -> PathBuf {
    std::env::var_os("SIGMA_TEST_LAUNCHER_EXE")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_BIN_EXE_sigma-file-manager-launcher")))
}

fn start_launcher(temporary: &Path, folder: &Path, capture: &Path) -> RunningLauncher {
    let data = temporary.join(DEFAULT_FILE_MANAGER_DATA_DIR_NAME);
    fs::create_dir_all(&data).unwrap();
    fs::write(
        data.join(DEFAULT_FILE_MANAGER_LAUNCH_TARGET_FILE_NAME),
        recorder().to_string_lossy().as_bytes(),
    )
    .unwrap();
    RunningLauncher(
        Command::new(launcher_executable())
            .env("LOCALAPPDATA", temporary)
            .env("SIGMA_TEST_LAUNCH_CAPTURE", capture)
            .arg(folder)
            .spawn()
            .unwrap(),
    )
}

fn find_adapter(shell: &IShellWindows, location: &VARIANT) -> bool {
    let mut window = 0;
    unsafe {
        shell
            .FindWindowSW(
                location,
                &VARIANT::new(),
                SWC_BROWSER,
                &mut window,
                SWFO_NEEDDISPATCH,
            )
            .is_ok()
    }
}

fn wait_until(mut predicate: impl FnMut() -> bool, timeout: Duration) {
    let started = Instant::now();
    while !predicate() {
        assert!(
            started.elapsed() < timeout,
            "Timed out waiting for actual shell handoff"
        );
        thread::sleep(Duration::from_millis(5));
    }
}

fn captures(path: &Path) -> Vec<Vec<String>> {
    fs::read_to_string(path)
        .unwrap_or_default()
        .lines()
        .filter_map(|line| serde_json::from_str(line).ok())
        .collect()
}

fn exercise_reveal(select_folder: bool, multi: bool, absolute_children: bool) {
    exercise_reveal_with_pidl_style(
        select_folder,
        multi,
        absolute_children,
        false,
        COINIT_APARTMENTTHREADED,
    );
}

fn exercise_reveal_with_pidl_style(
    select_folder: bool,
    multi: bool,
    absolute_children: bool,
    legacy_pidl: bool,
    model: COINIT,
) {
    exercise_reveal_in(
        select_folder,
        multi,
        absolute_children,
        legacy_pidl,
        model,
        None,
    );
}

fn exercise_reveal_in(
    select_folder: bool,
    multi: bool,
    absolute_children: bool,
    legacy_pidl: bool,
    model: COINIT,
    fixture_root: Option<&Path>,
) {
    let _apartment = Apartment::with_model(model);
    let temporary = match fixture_root {
        Some(root) => tempfile::Builder::new()
            .prefix("sigma-reveal-test-")
            .tempdir_in(root)
            .unwrap(),
        None => tempfile::tempdir().unwrap(),
    };
    let folder = temporary.path().join("родитель, with spaces");
    fs::create_dir(&folder).unwrap();
    let target = if select_folder {
        folder.join("каталог, nested")
    } else {
        folder.join("файл, hello world.txt")
    };
    if select_folder {
        fs::create_dir(&target).unwrap();
    } else {
        fs::write(&target, b"fixture").unwrap();
    }
    let second = folder.join("second.txt");
    fs::write(&second, b"fixture").unwrap();
    let capture = temporary.path().join("launches.jsonl");
    let mut launcher = start_launcher(temporary.path(), &folder, &capture);
    let shell: IShellWindows =
        unsafe { CoCreateInstance(&ShellWindows, None, CLSCTX_ALL).unwrap() };
    let parent = if absolute_children {
        // Electron parses an ending-with-separator parent through the desktop
        // shell folder, then passes the full absolute child PIDL to the API.
        let desktop = unsafe { SHGetDesktopFolder().unwrap() };
        let mut path = folder.to_string_lossy().encode_utf16().collect::<Vec<_>>();
        path.extend(['\\' as u16, 0]);
        let mut pidl = ptr::null_mut();
        unsafe {
            desktop
                .ParseDisplayName(
                    None,
                    None,
                    PCWSTR(path.as_ptr()),
                    None,
                    &mut pidl,
                    ptr::null_mut(),
                )
                .unwrap();
        }
        Pidl(pidl)
    } else {
        Pidl::new(&folder)
    };
    let canonical_parent = Pidl::new(&folder);
    let location = canonical_parent.variant();
    wait_until(|| find_adapter(&shell, &location), Duration::from_secs(2));

    let item = if legacy_pidl {
        let path = target
            .to_string_lossy()
            .encode_utf16()
            .chain([0])
            .collect::<Vec<_>>();
        let pidl = unsafe { ILCreateFromPathW(PCWSTR(path.as_ptr())) };
        assert!(!pidl.is_null());
        Pidl(pidl)
    } else {
        Pidl::new(&target)
    };
    let second_item = Pidl::new(&second);
    let caller_parent = if absolute_children {
        Pidl(unsafe { ILClone(parent.0) })
    } else {
        let clone = unsafe { ILClone(item.0) };
        assert!(!clone.is_null());
        assert!(unsafe { ILRemoveLastID(Some(clone)).as_bool() });
        Pidl(clone)
    };
    // The canonical alias may be published a few milliseconds before the
    // physical one. Wait for the caller's exact PIDL, not just either alias.
    wait_until(
        || find_adapter(&shell, &caller_parent.variant()),
        Duration::from_secs(2),
    );
    let started = Instant::now();
    let revealed = unsafe {
        if absolute_children {
            SHOpenFolderAndSelectItems(parent.0, Some(&[item.0.cast_const()]), 0)
        } else if multi {
            let children: [*const ITEMIDLIST; 2] =
                [ILFindLastID(item.0), ILFindLastID(second_item.0)];
            SHOpenFolderAndSelectItems(parent.0, Some(&children), 0)
        } else {
            // cidl=0: the API itself obtains the parent and sends a relative child.
            SHOpenFolderAndSelectItems(item.0, None, 0)
        }
    };
    assert!(revealed.is_ok(), "Native reveal failed: {revealed:?}");
    assert!(
        started.elapsed() < Duration::from_secs(2),
        "Regression: caller waited for the Explorer timeout"
    );
    let expected = if multi {
        vec![
            "/select,".to_string(),
            target.to_string_lossy().into_owned(),
            "/select,".to_string(),
            second.to_string_lossy().into_owned(),
        ]
    } else {
        vec![
            "/select,".to_string(),
            target.to_string_lossy().into_owned(),
        ]
    };
    wait_until(
        || captures(&capture).contains(&expected),
        Duration::from_secs(2),
    );
    if !multi {
        // Path equality must not swallow a second request to show the same item.
        let repeated = unsafe { SHOpenFolderAndSelectItems(item.0, None, 0) };
        assert!(
            repeated.is_ok(),
            "Repeated native reveal failed: {repeated:?}"
        );
        wait_until(
            || {
                captures(&capture)
                    .iter()
                    .filter(|args| **args == expected)
                    .count()
                    == 2
            },
            Duration::from_secs(1),
        );
    }
    // Successful unregister must not leave a phantom Explorer window behind.
    assert!(launcher.0.wait().unwrap().success());
    assert!(!find_adapter(&shell, &location));
    assert!(!find_adapter(&shell, &caller_parent.variant()));
}

fn downloads_path() -> PathBuf {
    unsafe {
        let path = SHGetKnownFolderPath(&FOLDERID_Downloads, KF_FLAG_DEFAULT, None).unwrap();
        let folder = PathBuf::from(path.to_string().unwrap());
        CoTaskMemFree(Some(path.0 as _));
        folder
    }
}

#[test]
fn telegram_reveal_inside_downloads_matches_filesystem_parent_alias() {
    let _apartment = Apartment::new();
    exercise_reveal_in(
        false,
        false,
        false,
        true,
        COINIT_APARTMENTTHREADED,
        Some(&downloads_path()),
    );
}

#[test]
fn electron_reveal_inside_downloads_matches_filesystem_parent_alias() {
    let _apartment = Apartment::new();
    exercise_reveal_in(
        false,
        false,
        true,
        false,
        COINIT_APARTMENTTHREADED,
        Some(&downloads_path()),
    );
}

#[test]
fn electron_folder_reveal_inside_downloads_preserves_selection_across_aliases() {
    let _apartment = Apartment::new();
    exercise_reveal_in(
        true,
        false,
        true,
        false,
        COINIT_APARTMENTTHREADED,
        Some(&downloads_path()),
    );
}

#[test]
fn native_file_reveal_returns_promptly_and_preserves_exact_path() {
    exercise_reveal(false, false, false);
}
#[test]
fn native_folder_reveal_selects_the_folder_in_its_parent() {
    exercise_reveal(true, false, false);
}
#[test]
fn native_multiple_relative_ids_are_forwarded_without_losing_selection() {
    exercise_reveal(false, true, false);
}

#[test]
fn electron_style_absolute_child_and_trailing_parent_separator_preserve_file() {
    exercise_reveal(false, false, true);
}

#[test]
fn electron_style_absolute_child_and_trailing_parent_separator_preserve_folder() {
    exercise_reveal(true, false, true);
}

#[test]
fn telegram_style_il_create_from_path_preserves_selected_file() {
    exercise_reveal_with_pidl_style(false, false, false, true, COINIT_APARTMENTTHREADED);
}

#[test]
fn multithreaded_com_caller_preserves_selected_file() {
    exercise_reveal_with_pidl_style(false, false, false, false, COINIT_MULTITHREADED);
}

#[test]
fn shell_launch_can_wait_for_input_idle_before_finding_the_adapter() {
    let _apartment = Apartment::new();
    let temporary = tempfile::tempdir().unwrap();
    let folder = temporary.path().join("shell startup");
    fs::create_dir(&folder).unwrap();
    let capture = temporary.path().join("launches.jsonl");
    let mut launcher = start_launcher(temporary.path(), &folder, &capture);
    let result = unsafe { WaitForInputIdle(HANDLE(launcher.0.as_raw_handle()), 1000) };
    assert_eq!(
        result, 0,
        "Shell launch waits for input idle before looking for the registered adapter"
    );
    assert!(
        launcher.0.try_wait().unwrap().is_none(),
        "Adapter must still be alive after shell startup synchronization"
    );
    let shell: IShellWindows =
        unsafe { CoCreateInstance(&ShellWindows, None, CLSCTX_ALL).unwrap() };
    let parent = Pidl::new(&folder);
    wait_until(
        || find_adapter(&shell, &parent.variant()),
        Duration::from_secs(1),
    );
}

#[test]
fn ordinary_folder_open_is_dispatched_once_without_select_switch() {
    let temporary = tempfile::tempdir().unwrap();
    let folder = temporary.path().join("ordinary");
    fs::create_dir(&folder).unwrap();
    let capture = temporary.path().join("launches.jsonl");
    let mut launcher = start_launcher(temporary.path(), &folder, &capture);
    wait_until(|| !captures(&capture).is_empty(), Duration::from_secs(2));
    assert!(launcher.0.wait().unwrap().success());
    assert_eq!(
        captures(&capture),
        vec![vec![folder.to_string_lossy().into_owned()]]
    );
}

#[test]
fn explicit_select_arguments_bypass_folder_bridge_and_are_not_requoted() {
    let temporary = tempfile::tempdir().unwrap();
    let data = temporary.path().join(DEFAULT_FILE_MANAGER_DATA_DIR_NAME);
    fs::create_dir(&data).unwrap();
    fs::write(
        data.join(DEFAULT_FILE_MANAGER_LAUNCH_TARGET_FILE_NAME),
        recorder().to_string_lossy().as_bytes(),
    )
    .unwrap();
    let capture = temporary.path().join("launches.jsonl");
    let arguments = vec![
        "/select,".to_string(),
        temporary
            .path()
            .join("кириллица, space.txt")
            .to_string_lossy()
            .into_owned(),
    ];
    let started = Instant::now();
    let status = Command::new(launcher_executable())
        .env("LOCALAPPDATA", temporary.path())
        .env("SIGMA_TEST_LAUNCH_CAPTURE", &capture)
        .args(&arguments)
        .status()
        .unwrap();
    assert!(status.success());
    assert!(started.elapsed() < Duration::from_secs(1));
    wait_until(|| !captures(&capture).is_empty(), Duration::from_secs(1));
    assert_eq!(captures(&capture), vec![arguments]);
}
