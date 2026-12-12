// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

//! SHOpenFolderAndSelectItems first opens the *parent* via Folder\shell\open,
//! then waits for an IShellWindows registration and sends IShellView::SelectItem.
//! A plain command-line redirect cannot receive that second part (and times out).
//! This short-lived STA adapter receives it without hooking any system process.

use std::{
    ffi::c_void,
    os::windows::ffi::OsStringExt,
    path::{Path, PathBuf},
    ptr,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use windows::core::{
    implement, Error, IUnknownImpl, Interface, Result, BSTR, GUID, HRESULT, PCWSTR, VARIANT,
};
use windows::Win32::Foundation::*;
use windows::Win32::System::Com::*;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Ole::*;
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::System::Variant::*;
use windows::Win32::UI::Shell::Common::ITEMIDLIST;
use windows::Win32::UI::Shell::*;
use windows::Win32::UI::WindowsAndMessaging::*;

fn unsupported<T>() -> Result<T> {
    Err(Error::from_hresult(E_NOTIMPL))
}

macro_rules! dispatch_impl {
    ($ty:ty) => {
        #[allow(non_snake_case)]
        impl IDispatch_Impl for $ty {
            fn GetTypeInfoCount(&self) -> Result<u32> {
                Ok(0)
            }
            fn GetTypeInfo(&self, _: u32, _: u32) -> Result<ITypeInfo> {
                unsupported()
            }
            fn GetIDsOfNames(
                &self,
                _: *const GUID,
                _: *const PCWSTR,
                _: u32,
                _: u32,
                _: *mut i32,
            ) -> Result<()> {
                unsupported()
            }
            fn Invoke(
                &self,
                _: i32,
                _: *const GUID,
                _: u32,
                _: DISPATCH_FLAGS,
                _: *const DISPPARAMS,
                _: *mut VARIANT,
                _: *mut EXCEPINFO,
                _: *mut u32,
            ) -> Result<()> {
                unsupported()
            }
        }
    };
}

#[implement(IDispatch, windows::Win32::System::Com::IServiceProvider, IShellView)]
struct RevealDocument {
    parent_pidl: Vec<u16>,
    window: usize,
    selected: Arc<Mutex<Selection>>,
}

#[derive(Clone, Default)]
struct Selection {
    paths: Vec<PathBuf>,
    revision: u64,
}
dispatch_impl!(RevealDocument_Impl);

#[allow(non_snake_case)]
impl IServiceProvider_Impl for RevealDocument_Impl {
    fn QueryService(
        &self,
        service: *const GUID,
        iid: *const GUID,
        out: *mut *mut c_void,
    ) -> Result<()> {
        if service.is_null() || iid.is_null() || out.is_null() {
            return Err(Error::from_hresult(E_POINTER));
        }
        unsafe {
            *out = ptr::null_mut();
            if *service != IFolderView::IID {
                return Err(Error::from_hresult(E_NOINTERFACE));
            }
            self.to_interface::<IShellView>().query(iid, out).ok()
        }
    }
}

#[allow(non_snake_case)]
impl IOleWindow_Impl for RevealDocument_Impl {
    fn GetWindow(&self) -> Result<HWND> {
        Ok(HWND(self.window as _))
    }
    fn ContextSensitiveHelp(&self, _: BOOL) -> Result<()> {
        unsupported()
    }
}

#[allow(non_snake_case)]
impl IShellView_Impl for RevealDocument_Impl {
    fn TranslateAccelerator(&self, _: *const MSG) -> HRESULT {
        S_FALSE
    }
    fn EnableModeless(&self, _: BOOL) -> Result<()> {
        Ok(())
    }
    fn UIActivate(&self, _: u32) -> Result<()> {
        Ok(())
    }
    fn Refresh(&self) -> Result<()> {
        Ok(())
    }
    fn CreateViewWindow(
        &self,
        _: Option<&IShellView>,
        _: *const FOLDERSETTINGS,
        _: Option<&IShellBrowser>,
        _: *const RECT,
    ) -> Result<HWND> {
        unsupported()
    }
    fn DestroyViewWindow(&self) -> Result<()> {
        unsupported()
    }
    fn GetCurrentInfo(&self) -> Result<FOLDERSETTINGS> {
        Ok(FOLDERSETTINGS {
            ViewMode: FVM_DETAILS.0 as _,
            fFlags: 0,
        })
    }
    fn AddPropertySheetPages(
        &self,
        _: u32,
        _: windows::Win32::UI::Controls::LPFNSVADDPROPSHEETPAGE,
        _: LPARAM,
    ) -> Result<()> {
        unsupported()
    }
    fn SaveViewState(&self) -> Result<()> {
        Ok(())
    }
    fn SelectItem(&self, child: *const ITEMIDLIST, flags: u32) -> Result<()> {
        if child.is_null() {
            return Err(Error::from_hresult(E_POINTER));
        }
        // Convert relative shell IDs only while the incoming COM call owns them.
        unsafe {
            let full = ILCombine(Some(self.parent_pidl.as_ptr().cast()), Some(child));
            if full.is_null() {
                return Err(Error::from_hresult(E_OUTOFMEMORY));
            }
            let full = OwnedPidl(full);
            let mut path = vec![0u16; 32768];
            if !SHGetPathFromIDListEx(full.0, &mut path, GPFIDL_DEFAULT).as_bool() {
                return unsupported();
            }
            let length = path.iter().position(|&c| c == 0).unwrap_or(path.len());
            let path = PathBuf::from(std::ffi::OsString::from_wide(&path[..length]));
            let mut selected = self
                .selected
                .lock()
                .map_err(|_| Error::from_hresult(E_FAIL))?;
            if flags & SVSI_DESELECTOTHERS.0 as u32 != 0 {
                selected.paths.clear();
            }
            if flags & SVSI_SELECT.0 as u32 != 0 {
                if !selected.paths.contains(&path) {
                    selected.paths.push(path);
                }
                // Repeating the same reveal is still a new request (e.g. after
                // Sigma was hidden); path equality alone must not suppress it.
                selected.revision = selected.revision.wrapping_add(1);
            }
        }
        Ok(())
    }
    fn GetItemObject(&self, _: &_SVGIO, _: *const GUID, out: *mut *mut c_void) -> Result<()> {
        if !out.is_null() {
            unsafe {
                *out = ptr::null_mut();
            }
        }
        unsupported()
    }
}

#[implement(IWebBrowserApp)]
struct RevealBrowser {
    window: usize,
    document: IDispatch,
    folder: String,
}
dispatch_impl!(RevealBrowser_Impl);

#[allow(non_snake_case)]
impl IWebBrowser_Impl for RevealBrowser_Impl {
    fn GoBack(&self) -> Result<()> {
        unsupported()
    }
    fn GoForward(&self) -> Result<()> {
        unsupported()
    }
    fn GoHome(&self) -> Result<()> {
        unsupported()
    }
    fn GoSearch(&self) -> Result<()> {
        unsupported()
    }
    fn Navigate(
        &self,
        _: &BSTR,
        _: *const VARIANT,
        _: *const VARIANT,
        _: *const VARIANT,
        _: *const VARIANT,
    ) -> Result<()> {
        unsupported()
    }
    fn Refresh(&self) -> Result<()> {
        Ok(())
    }
    fn Refresh2(&self, _: *const VARIANT) -> Result<()> {
        Ok(())
    }
    fn Stop(&self) -> Result<()> {
        Ok(())
    }
    fn Application(&self) -> Result<IDispatch> {
        self.to_interface::<IWebBrowserApp>().cast()
    }
    fn Parent(&self) -> Result<IDispatch> {
        unsupported()
    }
    fn Container(&self) -> Result<IDispatch> {
        unsupported()
    }
    fn Document(&self) -> Result<IDispatch> {
        Ok(self.document.clone())
    }
    fn TopLevelContainer(&self) -> Result<VARIANT_BOOL> {
        Ok(VARIANT_TRUE)
    }
    fn Type(&self) -> Result<BSTR> {
        Ok(BSTR::from("Sigma reveal adapter"))
    }
    fn Left(&self) -> Result<i32> {
        Ok(0)
    }
    fn SetLeft(&self, _: i32) -> Result<()> {
        unsupported()
    }
    fn Top(&self) -> Result<i32> {
        Ok(0)
    }
    fn SetTop(&self, _: i32) -> Result<()> {
        unsupported()
    }
    fn Width(&self) -> Result<i32> {
        Ok(0)
    }
    fn SetWidth(&self, _: i32) -> Result<()> {
        unsupported()
    }
    fn Height(&self) -> Result<i32> {
        Ok(0)
    }
    fn SetHeight(&self, _: i32) -> Result<()> {
        unsupported()
    }
    fn LocationName(&self) -> Result<BSTR> {
        Ok(BSTR::from(&self.folder))
    }
    fn LocationURL(&self) -> Result<BSTR> {
        Ok(BSTR::from(&self.folder))
    }
    fn Busy(&self) -> Result<VARIANT_BOOL> {
        Ok(VARIANT_FALSE)
    }
}

#[allow(non_snake_case)]
impl IWebBrowserApp_Impl for RevealBrowser_Impl {
    fn Quit(&self) -> Result<()> {
        unsupported()
    }
    fn ClientToWindow(&self, _: *mut i32, _: *mut i32) -> Result<()> {
        unsupported()
    }
    fn PutProperty(&self, _: &BSTR, _: &VARIANT) -> Result<()> {
        unsupported()
    }
    fn GetProperty(&self, _: &BSTR) -> Result<VARIANT> {
        unsupported()
    }
    fn Name(&self) -> Result<BSTR> {
        Ok(BSTR::from("Sigma File Manager"))
    }
    fn HWND(&self) -> Result<SHANDLE_PTR> {
        Ok(SHANDLE_PTR(self.window as _))
    }
    fn FullName(&self) -> Result<BSTR> {
        Ok(BSTR::from("sigma-file-manager-launcher.exe"))
    }
    fn Path(&self) -> Result<BSTR> {
        Ok(BSTR::from(&self.folder))
    }
    fn Visible(&self) -> Result<VARIANT_BOOL> {
        Ok(VARIANT_FALSE)
    }
    fn SetVisible(&self, _: VARIANT_BOOL) -> Result<()> {
        Ok(())
    }
    fn StatusBar(&self) -> Result<VARIANT_BOOL> {
        Ok(VARIANT_FALSE)
    }
    fn SetStatusBar(&self, _: VARIANT_BOOL) -> Result<()> {
        Ok(())
    }
    fn StatusText(&self) -> Result<BSTR> {
        Ok(BSTR::new())
    }
    fn SetStatusText(&self, _: &BSTR) -> Result<()> {
        Ok(())
    }
    fn ToolBar(&self) -> Result<i32> {
        Ok(0)
    }
    fn SetToolBar(&self, _: i32) -> Result<()> {
        Ok(())
    }
    fn MenuBar(&self) -> Result<VARIANT_BOOL> {
        Ok(VARIANT_FALSE)
    }
    fn SetMenuBar(&self, _: VARIANT_BOOL) -> Result<()> {
        Ok(())
    }
    fn FullScreen(&self) -> Result<VARIANT_BOOL> {
        Ok(VARIANT_FALSE)
    }
    fn SetFullScreen(&self, _: VARIANT_BOOL) -> Result<()> {
        Ok(())
    }
}

struct OwnedPidl(*mut ITEMIDLIST);
impl Drop for OwnedPidl {
    fn drop(&mut self) {
        unsafe {
            CoTaskMemFree(Some(self.0 as _));
        }
    }
}
unsafe fn parse_path(path: &Path) -> Result<OwnedPidl> {
    let path = path
        .to_string_lossy()
        .replace('/', "\\")
        .encode_utf16()
        .chain([0])
        .collect::<Vec<_>>();
    let mut pidl = ptr::null_mut();
    SHParseDisplayName(PCWSTR(path.as_ptr()), None, &mut pidl, 0, None)?;
    Ok(OwnedPidl(pidl))
}

unsafe fn parse_folder_locations(folder: &Path) -> Result<Vec<OwnedPidl>> {
    let mut locations = vec![parse_path(folder)?];
    // SHParseDisplayName optimizes paths below known folders (e.g. Downloads)
    // into namespace aliases. Telegram's ILCreateFromPath and Electron's
    // desktop ParseDisplayName instead use the filesystem hierarchy. The Shell
    // does not match those PIDLs even though both resolve to the same folder.
    let mut path = folder.to_string_lossy().replace('/', "\\");
    if !path.ends_with('\\') {
        path.push('\\');
    }
    let path = path.encode_utf16().chain([0]).collect::<Vec<_>>();
    let desktop = SHGetDesktopFolder()?;
    let mut physical = ptr::null_mut();
    desktop.ParseDisplayName(
        None,
        None,
        PCWSTR(path.as_ptr()),
        None,
        &mut physical,
        ptr::null_mut(),
    )?;
    let physical = OwnedPidl(physical);
    if !locations
        .iter()
        .any(|location| ILIsEqual(location.0, physical.0).as_bool())
    {
        locations.push(physical);
    }
    Ok(locations)
}

unsafe fn clone_pidl_to_words(pidl: *const ITEMIDLIST) -> Vec<u16> {
    let byte_count = ILGetSize(Some(pidl)) as usize;
    // SHITEMID.cb is a byte count, not a UTF-16 character count. A PIDL can have
    // an odd length; rounding DOWN drops a byte of its terminating SHITEMID.
    let mut words = vec![0u16; byte_count.div_ceil(2)];
    ptr::copy_nonoverlapping(
        pidl.cast::<u8>(),
        words.as_mut_ptr().cast::<u8>(),
        byte_count,
    );
    words
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cloned_pidl_preserves_the_terminator_at_odd_byte_lengths() {
        let original = [3u8, 0, 7, 0, 0];
        let clone = unsafe { clone_pidl_to_words(original.as_ptr().cast()) };
        let bytes =
            unsafe { std::slice::from_raw_parts(clone.as_ptr().cast::<u8>(), original.len()) };
        assert_eq!(bytes, original);
        assert_eq!(clone.len(), 3);
    }
}

struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe {
            CoUninitialize();
        }
    }
}
struct HiddenWindow(HWND);
impl Drop for HiddenWindow {
    fn drop(&mut self) {
        unsafe {
            let _ = DestroyWindow(self.0);
        }
    }
}
struct Registration {
    shell: IShellWindows,
    cookie: i32,
}

struct FolderLocation {
    // Revoke both registrations before destroying their message-only HWND.
    _registration: Registration,
    _pending_registration: Registration,
    _browser: IWebBrowserApp,
    _window: HiddenWindow,
}

unsafe fn register_folder_location(
    shell: &IShellWindows,
    folder: &Path,
    pidl: &OwnedPidl,
    selected: Arc<Mutex<Selection>>,
) -> Result<FolderLocation> {
    let window = HiddenWindow(CreateWindowExW(
        WINDOW_EX_STYLE(0),
        windows::core::w!("STATIC"),
        windows::core::w!("Sigma reveal adapter"),
        WINDOW_STYLE(0),
        0,
        0,
        0,
        0,
        HWND_MESSAGE,
        None,
        GetModuleHandleW(None)?,
        None,
    )?);
    let document: IDispatch = RevealDocument {
        parent_pidl: clone_pidl_to_words(pidl.0),
        window: window.0 .0 as usize,
        selected,
    }
    .into();
    let browser: IWebBrowserApp = RevealBrowser {
        window: window.0 .0 as usize,
        document,
        folder: folder.to_string_lossy().into_owned(),
    }
    .into();
    let dispatch: IDispatch = browser.cast()?;
    let location = InitVariantFromBuffer(pidl.0 as _, ILGetSize(Some(pidl.0)))?;
    // Publish the PIDL before WindowRegistered so a cold shell caller can
    // immediately match it, rather than observing a window without a location.
    let pending_cookie = shell
        .RegisterPending(
            GetCurrentThreadId() as i32,
            &location,
            &VARIANT::new(),
            SWC_BROWSER,
        )
        .map_err(|e| Error::new(e.code(), "IShellWindows::RegisterPending"))?;
    let pending_registration = Registration {
        shell: shell.clone(),
        cookie: pending_cookie,
    };
    let cookie = shell
        .Register(&dispatch, window.0 .0 as i32, SWC_BROWSER)
        .map_err(|e| Error::new(e.code(), "IShellWindows::Register"))?;
    let registration = Registration {
        shell: shell.clone(),
        cookie,
    };
    shell
        .OnNavigate(cookie, &location)
        .map_err(|e| Error::new(e.code(), "IShellWindows::OnNavigate"))?;
    Ok(FolderLocation {
        _registration: registration,
        _pending_registration: pending_registration,
        _browser: browser,
        _window: window,
    })
}
impl Drop for Registration {
    fn drop(&mut self) {
        unsafe {
            let _ = self.shell.Revoke(self.cookie);
        }
    }
}

pub fn receive_selection(
    folder: &Path,
    duration: Duration,
    mut on_request: impl FnMut(&[PathBuf]) -> Result<()>,
) -> Result<()> {
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
        let _apartment = Apartment;
        let shell: IShellWindows = CoCreateInstance(&ShellWindows, None, CLSCTX_ALL)?;
        let selected = Arc::new(Mutex::new(Selection::default()));
        let mut _locations = Vec::new();
        for pidl in parse_folder_locations(folder)? {
            _locations.push(register_folder_location(
                &shell,
                folder,
                &pidl,
                selected.clone(),
            )?);
        }
        let started = Instant::now();
        let until = started + duration;
        let mut previous_paths = Vec::new();
        let mut delivered_paths = Vec::new();
        let mut previous_revision = 0;
        let mut delivered_revision = 0;
        let mut changed_at = started;
        let mut opened_folder = false;
        let mut message = MSG::default();
        while Instant::now() < until {
            while PeekMessageW(&mut message, None, 0, 0, PM_REMOVE).as_bool() {
                let _ = TranslateMessage(&message);
                DispatchMessageW(&message);
            }
            let selection = selected
                .lock()
                .map_err(|_| Error::from_hresult(E_FAIL))?
                .clone();
            let paths = selection.paths;
            if selection.revision != previous_revision {
                previous_revision = selection.revision;
                previous_paths = paths.clone();
                changed_at = Instant::now();
            }
            if !paths.is_empty()
                && selection.revision != delivered_revision
                && changed_at.elapsed() >= Duration::from_millis(30)
            {
                on_request(&paths)?;
                delivered_paths = paths;
                delivered_revision = selection.revision;
            } else if previous_paths.is_empty()
                && !opened_folder
                && started.elapsed() >= Duration::from_millis(200)
            {
                // Ordinary folder opening has no subsequent SelectItem call.
                on_request(&[])?;
                opened_folder = true;
            }
            if MsgWaitForMultipleObjectsEx(None, 5, QS_ALLINPUT, MWMO_INPUTAVAILABLE) == WAIT_FAILED
            {
                return Err(Error::from_win32());
            }
        }
        if previous_revision != delivered_revision || (!opened_folder && delivered_paths.is_empty())
        {
            on_request(&previous_paths)?;
        }
        Ok(())
    }
}
