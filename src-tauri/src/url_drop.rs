// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

use std::cell::UnsafeCell;
use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use std::path::PathBuf;
use std::ptr;
use std::sync::{Mutex, OnceLock};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use crate::file_operations::move_items_impl;
use windows::core::{implement, w};
use windows::Win32::Foundation::{BOOL, HGLOBAL, HWND, LPARAM, POINT, POINTL};
use windows::Win32::Graphics::Gdi::ScreenToClient;
use windows::Win32::System::Com::{IDataObject, DVASPECT_CONTENT, FORMATETC, TYMED_HGLOBAL};
use windows::Win32::System::DataExchange::RegisterClipboardFormatW;
use windows::Win32::System::Memory::{GlobalLock, GlobalUnlock};
use windows::Win32::System::Ole::{
    IDropTarget, IDropTarget_Impl, RegisterDragDrop, ReleaseStgMedium, RevokeDragDrop, CF_HDROP,
    CF_UNICODETEXT, DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_MOVE, DROPEFFECT_NONE,
};
use windows::Win32::System::SystemServices::MODIFIERKEYS_FLAGS;
use windows::Win32::UI::Shell::{DragQueryFileW, HDROP};
use windows::Win32::UI::WindowsAndMessaging::EnumChildWindows;

static APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
static DROP_TARGET_PATH: OnceLock<Mutex<Option<String>>> = OnceLock::new();

#[derive(Serialize, Clone)]
struct DragPosition {
    x: f64,
    y: f64,
}

#[derive(Serialize, Clone)]
struct DragEnterPayload {
    paths: Vec<String>,
    position: DragPosition,
    operation: String,
}

#[derive(Serialize, Clone)]
struct DragOverPayload {
    position: DragPosition,
}

#[derive(Serialize, Clone)]
struct DragDropPayload {
    paths: Vec<String>,
    position: DragPosition,
    operation: String,
    handled: bool,
    success: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    target_path: Option<String>,
}

#[derive(Serialize, Clone)]
struct UrlDropPayload {
    urls: Vec<String>,
    position: DragPosition,
}

fn emit_event(event_name: &str, payload: impl Serialize + Clone) {
    if let Some(app) = APP_HANDLE.get() {
        let _ = app.emit_to("main", event_name, payload);
    }
}

fn drop_target_store() -> &'static Mutex<Option<String>> {
    DROP_TARGET_PATH.get_or_init(|| Mutex::new(None))
}

fn is_ephemeral_drop_path(path: &str) -> bool {
    let temp_path = std::env::temp_dir()
        .to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_ascii_lowercase();
    let candidate = path.replace('/', "\\").to_ascii_lowercase();

    candidate == temp_path || candidate.starts_with(&format!("{}\\", temp_path))
}

fn current_drop_target_path() -> Option<String> {
    drop_target_store().lock().ok().and_then(|path| path.clone())
}

#[tauri::command]
pub fn set_external_drop_target(path: Option<String>) -> Result<(), String> {
    let mut target = drop_target_store()
        .lock()
        .map_err(|_| "Failed to update the external drop target".to_string())?;
    *target = path;
    Ok(())
}

fn to_client_position(hwnd: HWND, pt: &POINTL) -> DragPosition {
    let mut point = POINT { x: pt.x, y: pt.y };
    let _ = unsafe { ScreenToClient(hwnd, &mut point) };
    DragPosition {
        x: point.x as f64,
        y: point.y as f64,
    }
}

unsafe fn extract_file_paths(data_obj: &IDataObject) -> Vec<String> {
    let format = FORMATETC {
        cfFormat: CF_HDROP.0,
        ptd: ptr::null_mut(),
        dwAspect: DVASPECT_CONTENT.0,
        lindex: -1,
        tymed: TYMED_HGLOBAL.0 as u32,
    };

    match unsafe { data_obj.GetData(&format) } {
        Ok(mut medium) => {
            let hdrop = HDROP(unsafe { medium.u.hGlobal.0 } as _);
            let item_count = unsafe { DragQueryFileW(hdrop, 0xFFFFFFFF, None) };
            let mut paths = Vec::new();

            for index in 0..item_count {
                let char_count = unsafe { DragQueryFileW(hdrop, index, None) } as usize;
                let mut buffer = vec![0u16; char_count + 1];
                unsafe { DragQueryFileW(hdrop, index, Some(&mut buffer)) };
                let path: PathBuf = OsString::from_wide(&buffer[0..char_count]).into();
                paths.push(path.to_string_lossy().to_string());
            }

            unsafe { ReleaseStgMedium(&mut medium) };

            paths
        }
        Err(_) => Vec::new(),
    }
}

unsafe fn extract_urls(data_obj: &IDataObject) -> Vec<String> {
    let mut urls = Vec::new();

    let format = FORMATETC {
        cfFormat: CF_UNICODETEXT.0,
        ptd: ptr::null_mut(),
        dwAspect: DVASPECT_CONTENT.0,
        lindex: -1,
        tymed: TYMED_HGLOBAL.0 as u32,
    };

    if let Ok(mut medium) = unsafe { data_obj.GetData(&format) } {
        let hglobal = unsafe { medium.u.hGlobal };
        let ptr = unsafe { GlobalLock(hglobal) };

        if !ptr.is_null() {
            let wide_ptr = ptr as *const u16;
            let mut len = 0;

            unsafe {
                while *wide_ptr.add(len) != 0 {
                    len += 1;
                }
            }

            let slice = unsafe { std::slice::from_raw_parts(wide_ptr, len) };
            let text = String::from_utf16_lossy(slice);
            let _ = unsafe { GlobalUnlock(hglobal) };

            for line in text.lines() {
                let trimmed = line.trim();

                if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
                    urls.push(trimmed.to_string());
                }
            }
        }

        unsafe { ReleaseStgMedium(&mut medium) };
    }

    urls
}

unsafe fn extract_preferred_drop_effect(data_obj: &IDataObject) -> DROPEFFECT {
    let format = FORMATETC {
        cfFormat: unsafe { RegisterClipboardFormatW(w!("Preferred DropEffect")) as u16 },
        ptd: ptr::null_mut(),
        dwAspect: DVASPECT_CONTENT.0,
        lindex: -1,
        tymed: TYMED_HGLOBAL.0 as u32,
    };

    let Ok(mut medium) = (unsafe { data_obj.GetData(&format) }) else {
        return DROPEFFECT_COPY;
    };

    let hglobal = HGLOBAL(unsafe { medium.u.hGlobal.0 });
    let pointer = unsafe { GlobalLock(hglobal) };
    let effect = if pointer.is_null() {
        DROPEFFECT_COPY
    } else {
        let effect = DROPEFFECT(unsafe { *(pointer as *const u32) });
        let _ = unsafe { GlobalUnlock(hglobal) };
        effect
    };

    unsafe { ReleaseStgMedium(&mut medium) };
    effect
}

fn drop_operation(effect: DROPEFFECT) -> String {
    if effect.0 & DROPEFFECT_MOVE.0 != 0 {
        "move".to_string()
    } else {
        "copy".to_string()
    }
}

#[implement(IDropTarget)]
struct UrlAwareDropTarget {
    hwnd: HWND,
    cursor_effect: UnsafeCell<DROPEFFECT>,
    is_valid_drag: UnsafeCell<bool>,
}

impl UrlAwareDropTarget {
    fn new(hwnd: HWND) -> Self {
        Self {
            hwnd,
            cursor_effect: UnsafeCell::new(DROPEFFECT_NONE),
            is_valid_drag: UnsafeCell::new(false),
        }
    }
}

#[allow(non_snake_case)]
impl IDropTarget_Impl for UrlAwareDropTarget_Impl {
    fn DragEnter(
        &self,
        pDataObj: Option<&IDataObject>,
        _grfKeyState: MODIFIERKEYS_FLAGS,
        pt: &POINTL,
        pdwEffect: *mut DROPEFFECT,
    ) -> windows::core::Result<()> {
        let Some(data_obj) = pDataObj else {
            unsafe {
                *pdwEffect = DROPEFFECT_NONE;
                *self.cursor_effect.get() = DROPEFFECT_NONE;
            }
            return Ok(());
        };

        let position = to_client_position(self.hwnd, pt);

        let paths = unsafe { extract_file_paths(data_obj) };
        let urls = unsafe { extract_urls(data_obj) };
        let preferred_effect = unsafe { extract_preferred_drop_effect(data_obj) };
        let effective_effect = if paths.iter().any(|path| is_ephemeral_drop_path(path)) {
            DROPEFFECT_COPY
        } else {
            preferred_effect
        };
        let operation = drop_operation(effective_effect);
        let is_valid = !paths.is_empty() || !urls.is_empty();

        unsafe {
            *self.is_valid_drag.get() = is_valid;
        }

        if !is_valid {
            unsafe {
                *pdwEffect = DROPEFFECT_NONE;
                *self.cursor_effect.get() = DROPEFFECT_NONE;
            }
            return Ok(());
        }

        emit_event(
            "tauri://drag-enter",
            DragEnterPayload {
                paths,
                position: position.clone(),
                operation,
            },
        );

        if !urls.is_empty() {
            emit_event("app://url-drag-enter", UrlDropPayload { urls, position });
        }

        unsafe {
            *pdwEffect = effective_effect;
            *self.cursor_effect.get() = effective_effect;
        }

        Ok(())
    }

    fn DragOver(
        &self,
        _grfKeyState: MODIFIERKEYS_FLAGS,
        pt: &POINTL,
        pdwEffect: *mut DROPEFFECT,
    ) -> windows::core::Result<()> {
        if unsafe { *self.is_valid_drag.get() } {
            let position = to_client_position(self.hwnd, pt);
            emit_event("tauri://drag-over", DragOverPayload { position });
        }

        unsafe { *pdwEffect = *self.cursor_effect.get() };
        Ok(())
    }

    fn DragLeave(&self) -> windows::core::Result<()> {
        if unsafe { *self.is_valid_drag.get() } {
            emit_event("tauri://drag-leave", ());
        }

        Ok(())
    }

    fn Drop(
        &self,
        pDataObj: Option<&IDataObject>,
        _grfKeyState: MODIFIERKEYS_FLAGS,
        pt: &POINTL,
        pdwEffect: *mut DROPEFFECT,
    ) -> windows::core::Result<()> {
        if !unsafe { *self.is_valid_drag.get() } {
            return Ok(());
        }

        let Some(data_obj) = pDataObj else {
            return Ok(());
        };

        let position = to_client_position(self.hwnd, pt);

        let paths = unsafe { extract_file_paths(data_obj) };
        let urls = unsafe { extract_urls(data_obj) };
        let operation = drop_operation(unsafe { extract_preferred_drop_effect(data_obj) });

        if !paths.is_empty() && paths.iter().any(|path| is_ephemeral_drop_path(path)) {
            if let Some(destination_path) = current_drop_target_path() {
                let mut progress_none: Option<
                    &mut dyn FnMut(u32, String, Option<u64>, Option<u64>),
                > = None;
                let (result, _cancelled) = move_items_impl(
                    paths,
                    destination_path.clone(),
                    None,
                    None,
                    None,
                    &mut progress_none,
                );
                let success = result.success;

                unsafe {
                    *pdwEffect = if success {
                        DROPEFFECT_MOVE
                    } else {
                        DROPEFFECT_NONE
                    };
                }

                emit_event(
                    "tauri://drag-drop",
                    DragDropPayload {
                        paths: Vec::new(),
                        position: position.clone(),
                        operation: "move".to_string(),
                        handled: true,
                        success,
                        error: result.error,
                        target_path: Some(destination_path),
                    },
                );

                return Ok(());
            }
        }

        emit_event(
            "tauri://drag-drop",
            DragDropPayload {
                paths,
                position: position.clone(),
                operation,
                handled: false,
                success: false,
                error: None,
                target_path: None,
            },
        );

        if !urls.is_empty() {
            emit_event("app://url-drop", UrlDropPayload { urls, position });
        }

        Ok(())
    }
}

unsafe fn replace_drop_handlers(container_hwnd: HWND) {
    unsafe extern "system" fn enum_callback(hwnd: HWND, _lparam: LPARAM) -> BOOL {
        let target: IDropTarget = UrlAwareDropTarget::new(hwnd).into();

        let _ = RevokeDragDrop(hwnd);
        let _ = RegisterDragDrop(hwnd, &target);

        true.into()
    }

    let _ = EnumChildWindows(container_hwnd, Some(enum_callback), LPARAM(0));
}

pub fn setup(app_handle: &AppHandle) {
    let _ = APP_HANDLE.set(app_handle.clone());

    let window = match app_handle.get_webview_window("main") {
        Some(window) => window,
        None => return,
    };

    let _ = window.with_webview(|webview| {
        #[cfg(windows)]
        unsafe {
            let controller = webview.controller();
            let mut parent_ptr: *mut std::ffi::c_void = ptr::null_mut();

            if controller
                .ParentWindow((&mut parent_ptr) as *mut _ as *mut _)
                .is_ok()
                && !parent_ptr.is_null()
            {
                let parent_hwnd = HWND(parent_ptr);
                replace_drop_handlers(parent_hwnd);
            }
        }
    });
}
