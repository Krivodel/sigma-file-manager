// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

#![cfg(windows)]
#![windows_subsystem = "windows"]

use std::ffi::{c_void, OsString};
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::path::{Path, PathBuf};
use std::ptr;
use std::sync::Mutex;

use sfm_default_file_manager_common::DEFAULT_FILE_MANAGER_LAUNCH_TARGET_FILE_NAME;
use windows::core::{implement, Error, GUID, HRESULT, Interface, PCWSTR, PSTR};
use windows::Win32::Foundation::{CLASS_E_CLASSNOTAVAILABLE, CLASS_E_NOAGGREGATION, E_POINTER};
use windows::Win32::System::Com::{
    CoCreateInstance, IClassFactory, IClassFactory_Impl, IDataObject, IPersistFile,
    CLSCTX_INPROC_SERVER, STGM,
};
use windows::Win32::System::Com::{DVASPECT_CONTENT, FORMATETC, TYMED_HGLOBAL};
use windows::Win32::System::Ole::{CF_HDROP, ReleaseStgMedium};
use windows::Win32::UI::Shell::{
    DragQueryFileW, HDROP, IContextMenu, IContextMenu_Impl, IShellExtInit, IShellExtInit_Impl,
    IShellLinkW, ShellLink, SLGP_RAWPATH,
};
use windows::Win32::UI::WindowsAndMessaging::{
    AppendMenuW, HMENU, MF_STRING,
};

const CLSID: GUID = GUID::from_u128(0x9f2c3a7b_0c2d_4b5a_9f1e_6d8c2b4a7e90);
const SYSTEM_OPEN_CONTAINING_FOLDER_CLSID: GUID =
    GUID::from_u128(0x37ea3a21_7493_4208_a011_7f9ea79ce9f5);
const MENU_TEXT: &str = "Расположение файла";

fn wide(value: &str) -> Vec<u16> {
    std::ffi::OsStr::new(value).encode_wide().chain([0]).collect()
}

unsafe fn drop_path(data: &IDataObject) -> Option<PathBuf> {
    let format = FORMATETC {
        cfFormat: CF_HDROP.0,
        ptd: ptr::null_mut(),
        dwAspect: DVASPECT_CONTENT.0,
        lindex: -1,
        tymed: TYMED_HGLOBAL.0 as u32,
    };
    let mut medium = data.GetData(&format).ok()?;
    let hdrop = HDROP(medium.u.hGlobal.0 as _);
    let length = DragQueryFileW(hdrop, 0, None) as usize;
    if length == 0 {
        ReleaseStgMedium(&mut medium);
        return None;
    }
    let mut buffer = vec![0u16; length + 1];
    DragQueryFileW(hdrop, 0, Some(&mut buffer));
    ReleaseStgMedium(&mut medium);
    Some(PathBuf::from(OsString::from_wide(&buffer[..length])))
}

unsafe fn shortcut_target(shortcut: &Path) -> Option<PathBuf> {
    let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
    let persist: IPersistFile = link.cast().ok()?;
    let path = wide(&shortcut.to_string_lossy());
    persist.Load(PCWSTR(path.as_ptr()), STGM(0)).ok()?;

    let mut buffer = vec![0u16; 32768];
    link.GetPath(&mut buffer, ptr::null_mut(), SLGP_RAWPATH.0 as u32).ok()?;
    let length = buffer.iter().position(|value| *value == 0)?;
    if length == 0 {
        None
    } else {
        Some(PathBuf::from(OsString::from_wide(&buffer[..length])))
    }
}

#[implement(IShellExtInit, IContextMenu)]
struct SigmaShellExtension {
    shortcut: Mutex<Option<PathBuf>>,
}

impl SigmaShellExtension {
    fn new() -> Self {
        Self {
            shortcut: Mutex::new(None),
        }
    }

    fn open_in_sigma(&self) -> windows::core::Result<()> {
        let shortcut = self
            .shortcut
            .lock()
            .map_err(|_| Error::from_win32())?
            .clone()
            .ok_or_else(Error::from_win32)?;
        let target = unsafe { shortcut_target(&shortcut) }.unwrap_or(shortcut);
        let local_app_data = std::env::var_os("LOCALAPPDATA").ok_or_else(Error::from_win32)?;
        let launch_target = Path::new(&local_app_data)
            .join("com.sigma-file-manager.default-file-manager")
            .join(DEFAULT_FILE_MANAGER_LAUNCH_TARGET_FILE_NAME);
        let sigma = std::fs::read_to_string(launch_target).map_err(|_| Error::from_win32())?;
        let argument = format!(r#"/select,"{}""#, target.to_string_lossy());
        std::process::Command::new(sigma.trim())
            .arg(argument)
            .spawn()
            .map_err(|_| Error::from_win32())?;
        Ok(())
    }
}

#[allow(non_snake_case)]
impl IShellExtInit_Impl for SigmaShellExtension_Impl {
    fn Initialize(
        &self,
        _pidlfolder: *const windows::Win32::UI::Shell::Common::ITEMIDLIST,
        data: Option<&IDataObject>,
        _hkeyprogid: windows::Win32::System::Registry::HKEY,
    ) -> windows::core::Result<()> {
        let shortcut = data.and_then(|value| unsafe { drop_path(value) });
        *self.shortcut.lock().map_err(|_| Error::from_win32())? = shortcut;
        Ok(())
    }
}

#[allow(non_snake_case)]
impl IContextMenu_Impl for SigmaShellExtension_Impl {
    fn QueryContextMenu(
        &self,
        menu: HMENU,
        index: u32,
        id_first: u32,
        _id_last: u32,
        _flags: u32,
    ) -> windows::core::Result<()> {
        let label = wide(MENU_TEXT);
        unsafe { AppendMenuW(menu, MF_STRING, id_first as usize, PCWSTR(label.as_ptr()))? };
        let _ = index;
        // QueryContextMenu encodes the number of inserted commands in the low
        // word of its HRESULT. The generated windows-rs trait exposes this as
        // Result<()>, so return the successful HRESULT explicitly.
        Err(Error::from_hresult(HRESULT(1)))
    }

    fn InvokeCommand(
        &self,
        info: *const windows::Win32::UI::Shell::CMINVOKECOMMANDINFO,
    ) -> windows::core::Result<()> {
        if info.is_null() {
            return Err(Error::from_hresult(E_POINTER));
        }
        let command = unsafe { *info };
        if command.lpVerb.0 as usize != 0 {
            let verb = unsafe {
                std::ffi::CStr::from_ptr(command.lpVerb.0 as *const i8)
                    .to_string_lossy()
                    .to_ascii_lowercase()
            };
            if verb != "opencontaining" {
                return Err(Error::from_win32());
            }
        }
        self.open_in_sigma()
    }

    fn GetCommandString(
        &self,
        _id: usize,
        _type: u32,
        _reserved: *const u32,
        _buffer: PSTR,
        _length: u32,
    ) -> windows::core::Result<()> {
        Ok(())
    }
}

#[implement(IClassFactory)]
struct SigmaClassFactory;

#[allow(non_snake_case)]
impl IClassFactory_Impl for SigmaClassFactory_Impl {
    fn CreateInstance(
        &self,
        outer: Option<&windows::core::IUnknown>,
        riid: *const GUID,
        object: *mut *mut c_void,
    ) -> windows::core::Result<()> {
        if outer.is_some() {
            return Err(Error::from_hresult(CLASS_E_NOAGGREGATION));
        }
        if riid.is_null() || object.is_null() {
            return Err(Error::from_hresult(E_POINTER));
        }
        let instance: windows::core::IUnknown = SigmaShellExtension::new().into();
        unsafe { instance.query(riid, object).ok() }
    }

    fn LockServer(&self, _lock: windows::Win32::Foundation::BOOL) -> windows::core::Result<()> {
        Ok(())
    }
}

#[no_mangle]
pub unsafe extern "system" fn DllGetClassObject(
    clsid: *const GUID,
    riid: *const GUID,
    object: *mut *mut c_void,
) -> HRESULT {
    if clsid.is_null()
        || riid.is_null()
        || object.is_null()
        || (*clsid != CLSID && *clsid != SYSTEM_OPEN_CONTAINING_FOLDER_CLSID)
    {
        return CLASS_E_CLASSNOTAVAILABLE;
    }
    let factory: IClassFactory = SigmaClassFactory.into();
    factory.query(riid, object)
}

#[no_mangle]
pub extern "system" fn DllCanUnloadNow() -> HRESULT {
    HRESULT(1)
}

#[no_mangle]
pub extern "system" fn DllRegisterServer() -> HRESULT {
    HRESULT(0)
}

#[no_mangle]
pub extern "system" fn DllUnregisterServer() -> HRESULT {
    HRESULT(0)
}
