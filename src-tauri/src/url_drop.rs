// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

use std::cell::Cell;
use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use std::path::PathBuf;
use std::ptr;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{self, TryRecvError};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use windows::core::{implement, w, HSTRING};
use windows::Win32::Foundation::{BOOL, HGLOBAL, HWND, LPARAM, POINT, POINTL};
use windows::Win32::Graphics::Gdi::ScreenToClient;
use windows::Win32::System::Com::{IDataObject, DVASPECT_CONTENT, FORMATETC, TYMED_HGLOBAL};
use windows::Win32::System::DataExchange::RegisterClipboardFormatW;
use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
use windows::Win32::System::Ole::{
    IDropTarget, IDropTarget_Impl, RegisterDragDrop, ReleaseStgMedium, RevokeDragDrop, CF_HDROP,
    CF_UNICODETEXT, DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_MOVE, DROPEFFECT_NONE,
};
use windows::Win32::System::SystemServices::{MK_CONTROL, MK_SHIFT, MODIFIERKEYS_FLAGS};
use windows::Win32::UI::Shell::{
    BHID_SFUIObject, DragQueryFileW, IShellItem, SHCreateItemFromParsingName, HDROP,
};
use windows::Win32::UI::WindowsAndMessaging::{
    DispatchMessageW, EnumChildWindows, IsWindow, MsgWaitForMultipleObjectsEx, PeekMessageW,
    PostQuitMessage, TranslateMessage, MSG, MWMO_INPUTAVAILABLE, PM_REMOVE, QS_ALLINPUT, WM_QUIT,
};

static APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
static NEXT_ID: AtomicU32 = AtomicU32::new(1);
static PENDING: Mutex<Option<(u32, mpsc::Sender<DropReply>)>> = Mutex::new(None);

#[derive(Serialize, Clone)]
struct DragPosition {
    x: f64,
    y: f64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DragPayload {
    position: DragPosition,
    operation: &'static str,
    lock_folder: bool,
    paths: Vec<String>,
    urls: Vec<String>,
    virtual_files: bool,
    drop_id: Option<u32>,
}

enum DropReply {
    Claim,
    Complete(bool),
    Shell(String, tokio::sync::oneshot::Sender<Result<bool, String>>),
}

#[tauri::command]
pub async fn respond_external_drop(
    id: u32,
    success: Option<bool>,
    shell_path: Option<String>,
) -> Result<bool, String> {
    let sender = {
        let pending = PENDING.lock().map_err(|e| e.to_string())?;
        let Some((active, sender)) = pending.as_ref() else {
            return Ok(false);
        };
        if *active != id {
            return Ok(false);
        }
        sender.clone()
    };
    if let Some(path) = shell_path {
        let (reply, result) = tokio::sync::oneshot::channel();
        if sender.send(DropReply::Shell(path, reply)).is_err() {
            return Ok(false);
        }
        return result.await.unwrap_or(Ok(false));
    }
    Ok(sender
        .send(success.map_or(DropReply::Claim, DropReply::Complete))
        .is_ok())
}

fn emit_event(event_name: &str, payload: impl Serialize + Clone) -> bool {
    APP_HANDLE
        .get()
        .is_some_and(|app| app.emit_to("main", event_name, payload).is_ok())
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
            let len = unsafe { GlobalSize(hglobal) } / 2;
            let slice = unsafe { std::slice::from_raw_parts(wide_ptr, len) };
            let end = slice.iter().position(|&c| c == 0).unwrap_or(len);
            let text = String::from_utf16_lossy(&slice[..end]);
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
    if unsafe { GlobalSize(hglobal) } < 4 {
        unsafe { ReleaseStgMedium(&mut medium) };
        return DROPEFFECT_COPY;
    }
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

fn offers(data: &IDataObject, format: u16) -> bool {
    let format = FORMATETC {
        cfFormat: format,
        ptd: ptr::null_mut(),
        dwAspect: DVASPECT_CONTENT.0,
        lindex: -1,
        tymed: TYMED_HGLOBAL.0 as u32,
    };
    unsafe { data.QueryGetData(&format).is_ok() }
}

fn offers_shell_items(data: &IDataObject) -> bool {
    [
        w!("FileGroupDescriptorW"),
        w!("FileGroupDescriptor"),
        w!("Shell IDList Array"),
    ]
    .iter()
    .any(|name| offers(data, unsafe { RegisterClipboardFormatW(*name) } as u16))
}

// Preserve delayed streams in the original IDataObject for the Shell's folder handler.
fn shell_copy(data: &IDataObject, path: &str, point: POINTL) -> windows::core::Result<bool> {
    unsafe {
        let folder: IShellItem =
            SHCreateItemFromParsingName(&HSTRING::from(path.replace('/', "\\").as_str()), None)?;
        let target: IDropTarget = folder.BindToHandler(None, &BHID_SFUIObject)?;
        let mut effect = DROPEFFECT_COPY;
        target.DragEnter(data, MK_CONTROL, point, &mut effect)?;
        if effect.0 & DROPEFFECT_COPY.0 == 0 {
            target.DragLeave()?;
            return Ok(false);
        }
        effect = DROPEFFECT_COPY;
        target.Drop(data, MK_CONTROL, point, &mut effect)?;
        Ok(effect != DROPEFFECT_NONE)
    }
}

// Archive managers can remove CF_HDROP sources the instant IDropTarget::Drop
// returns. Pump messages until the WebView's normal conflict dialog and job
// finish. Never hold a mutex across dispatch, COM calls or user input.
fn receive_drop(hwnd: HWND, data: &IDataObject, point: POINTL, mut payload: DragPayload) -> bool {
    let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
    let (sender, receiver) = mpsc::channel();
    {
        let Ok(mut pending) = PENDING.lock() else {
            return false;
        };
        if pending.is_some() {
            return false;
        }
        *pending = Some((id, sender));
    }
    struct Reset;
    impl Drop for Reset {
        fn drop(&mut self) {
            if let Ok(mut pending) = PENDING.lock() {
                *pending = None;
            }
        }
    }
    let _reset = Reset;
    let virtual_files = payload.virtual_files;
    payload.drop_id = Some(id);
    if !emit_event("tauri://drag-drop", payload) {
        return false;
    }
    let mut deadline = Instant::now() + Duration::from_secs(5);
    while Instant::now() < deadline && unsafe { IsWindow(hwnd) }.as_bool() {
        match receiver.try_recv() {
            Ok(DropReply::Claim) => {
                // Refreshed while a dialog or job is alive, including long transfers.
                deadline = Instant::now() + Duration::from_secs(120);
                continue;
            }
            Ok(DropReply::Complete(success)) => return success,
            Ok(DropReply::Shell(path, reply)) if virtual_files => {
                let result = shell_copy(data, &path, point).map_err(|err| err.to_string());
                let success = matches!(result, Ok(true));
                let _ = reply.send(result);
                return success;
            }
            Ok(DropReply::Shell(..)) | Err(TryRecvError::Disconnected) => return false,
            Err(TryRecvError::Empty) => {}
        }
        unsafe {
            MsgWaitForMultipleObjectsEx(None, 25, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
            let mut message = MSG::default();
            for _ in 0..64 {
                if !PeekMessageW(&mut message, None, 0, 0, PM_REMOVE).as_bool() {
                    break;
                }
                if message.message == WM_QUIT {
                    PostQuitMessage(message.wParam.0 as i32);
                    return false;
                }
                let _ = TranslateMessage(&message);
                DispatchMessageW(&message);
            }
        }
    }
    false
}

fn choose_effect(allowed: DROPEFFECT, preferred: DROPEFFECT, copy_only: bool) -> DROPEFFECT {
    if !copy_only
        && allowed.0 & DROPEFFECT_MOVE.0 != 0
        && (preferred.0 & DROPEFFECT_MOVE.0 != 0 || allowed.0 & DROPEFFECT_COPY.0 == 0)
    {
        DROPEFFECT_MOVE
    } else if allowed.0 & DROPEFFECT_COPY.0 != 0 {
        DROPEFFECT_COPY
    } else {
        DROPEFFECT_NONE
    }
}

#[implement(IDropTarget)]
struct UrlAwareDropTarget {
    hwnd: HWND,
    effect: Cell<DROPEFFECT>,
    allowed: Cell<DROPEFFECT>,
}

impl UrlAwareDropTarget {
    fn new(hwnd: HWND) -> Self {
        Self {
            hwnd,
            effect: Cell::new(DROPEFFECT_NONE),
            allowed: Cell::new(DROPEFFECT_NONE),
        }
    }

    fn payload(&self, pt: &POINTL, keys: MODIFIERKEYS_FLAGS, effect: DROPEFFECT) -> DragPayload {
        DragPayload {
            position: to_client_position(self.hwnd, pt),
            operation: if effect == DROPEFFECT_MOVE {
                "move"
            } else {
                "copy"
            },
            lock_folder: keys.contains(MK_CONTROL),
            paths: Vec::new(),
            urls: Vec::new(),
            virtual_files: false,
            drop_id: None,
        }
    }

    fn with_keys(&self, keys: MODIFIERKEYS_FLAGS) -> DROPEFFECT {
        if self.effect.get() != DROPEFFECT_NONE
            && keys.contains(MK_SHIFT)
            && self.allowed.get().contains(DROPEFFECT_COPY)
        {
            DROPEFFECT_COPY
        } else {
            self.effect.get()
        }
    }
}

#[allow(non_snake_case)]
impl IDropTarget_Impl for UrlAwareDropTarget_Impl {
    fn DragEnter(
        &self,
        obj: Option<&IDataObject>,
        keys: MODIFIERKEYS_FLAGS,
        pt: &POINTL,
        out: *mut DROPEFFECT,
    ) -> windows::core::Result<()> {
        self.allowed.set(unsafe { *out });
        self.effect.set(DROPEFFECT_NONE);
        unsafe {
            *out = DROPEFFECT_NONE;
        }
        let Some(data) = obj else {
            return Ok(());
        };
        // Do not request file contents from delayed renderers while hovering.
        let files = offers(data, CF_HDROP.0);
        let urls = if files {
            Vec::new()
        } else {
            unsafe { extract_urls(data) }
        };
        let virtual_files = !files && urls.is_empty() && offers_shell_items(data);
        if !files && urls.is_empty() && !virtual_files {
            return Ok(());
        }
        let preferred = unsafe { extract_preferred_drop_effect(data) };
        self.effect
            .set(choose_effect(self.allowed.get(), preferred, !files));
        let effect = self.with_keys(keys);
        if effect != DROPEFFECT_NONE {
            let mut payload = self.payload(pt, keys, effect);
            payload.urls = urls;
            payload.virtual_files = virtual_files;
            emit_event("tauri://drag-enter", payload);
            unsafe {
                *out = effect;
            }
        }
        Ok(())
    }

    fn DragOver(
        &self,
        keys: MODIFIERKEYS_FLAGS,
        pt: &POINTL,
        out: *mut DROPEFFECT,
    ) -> windows::core::Result<()> {
        let effect = self.with_keys(keys);
        if effect != DROPEFFECT_NONE {
            emit_event("tauri://drag-over", self.payload(pt, keys, effect));
        }
        unsafe {
            *out = effect;
        }
        Ok(())
    }

    fn DragLeave(&self) -> windows::core::Result<()> {
        if self.effect.replace(DROPEFFECT_NONE) != DROPEFFECT_NONE {
            emit_event("tauri://drag-leave", ());
        }
        Ok(())
    }

    fn Drop(
        &self,
        obj: Option<&IDataObject>,
        keys: MODIFIERKEYS_FLAGS,
        pt: &POINTL,
        out: *mut DROPEFFECT,
    ) -> windows::core::Result<()> {
        unsafe {
            *out = DROPEFFECT_NONE;
        }
        let Some(data) = obj else {
            return self.DragLeave();
        };
        let mut effect = self.with_keys(keys);
        if effect == DROPEFFECT_NONE {
            return self.DragLeave();
        }
        let paths = unsafe { extract_file_paths(data) };
        // Only delayed streams need staging. Physical paths (including 7-Zip)
        // remain owned by the sender until receive_drop returns.
        let staged =
            if paths.is_empty() && unsafe { crate::virtual_files::count_virtual_files(data) } > 0 {
                unsafe { crate::virtual_files::stage_virtual_files(data) }.ok()
            } else {
                None
            };
        let paths = staged.clone().unwrap_or(paths);
        let urls = if paths.is_empty() {
            unsafe { extract_urls(data) }
        } else {
            Vec::new()
        };
        let virtual_files = paths.is_empty() && urls.is_empty() && offers_shell_items(data);
        if paths.is_empty() && urls.is_empty() && !virtual_files {
            return self.DragLeave();
        }
        if staged.is_some()
            || paths.is_empty()
            || paths.iter().any(|path| is_ephemeral_drop_path(path))
        {
            effect = choose_effect(self.allowed.get(), DROPEFFECT_COPY, true);
        }
        if effect == DROPEFFECT_NONE {
            if let Some(paths) = staged {
                crate::virtual_files::discard_staged_virtual_files(&paths);
            }
            return self.DragLeave();
        }
        let mut payload = self.payload(pt, keys, effect);
        payload.paths = paths;
        payload.urls = urls;
        payload.virtual_files = virtual_files;
        self.effect.set(DROPEFFECT_NONE);
        let ok = if !payload.urls.is_empty() {
            emit_event("tauri://drag-drop", payload)
        } else {
            receive_drop(self.hwnd, data, *pt, payload)
        };
        if let Some(paths) = staged {
            crate::virtual_files::discard_staged_virtual_files(&paths);
        }
        // Sigma performs the move itself. Never ask the source to delete
        // the original selection, which can include skipped or cancelled items.
        if ok && effect == DROPEFFECT_COPY {
            unsafe {
                *out = DROPEFFECT_COPY;
            }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn temporary_sources_are_copied_and_never_request_source_deletion() {
        let both = DROPEFFECT_COPY | DROPEFFECT_MOVE;
        assert_eq!(choose_effect(both, DROPEFFECT_MOVE, true), DROPEFFECT_COPY);
        assert_eq!(
            choose_effect(DROPEFFECT_MOVE, DROPEFFECT_MOVE, true),
            DROPEFFECT_NONE
        );
        assert_eq!(
            choose_effect(DROPEFFECT_COPY, DROPEFFECT_MOVE, false),
            DROPEFFECT_COPY
        );
        assert_eq!(choose_effect(both, DROPEFFECT_MOVE, false), DROPEFFECT_MOVE);
        assert_eq!(choose_effect(both, DROPEFFECT_COPY, false), DROPEFFECT_COPY);
    }

    #[test]
    fn temp_detection_respects_directory_boundaries() {
        let root = std::env::temp_dir();
        let file = root.join("7zTmp").join("test.txt");
        assert!(is_ephemeral_drop_path(
            &file.to_string_lossy().replace('\\', "/")
        ));
        let other = root.with_file_name(format!(
            "{}-other",
            root.file_name().unwrap().to_string_lossy()
        ));
        assert!(!is_ephemeral_drop_path(
            &other.join("test.txt").to_string_lossy()
        ));
    }
}
