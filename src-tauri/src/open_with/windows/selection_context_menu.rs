// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

//! A Shell selection spanning multiple parents. Windows still owns menu
//! discovery and invocation; the folder adapter supplies a complete IDataObject
//! with both Shell IDList Array and CF_HDROP instead of the desktop's partial one.

use crate::open_with::utils::prepare_shell_path;
use std::{
    collections::BTreeSet, ffi::c_void, mem::ManuallyDrop, os::windows::ffi::OsStrExt, path::Path,
};
use windows::core::{implement, Error, Interface, Result, GUID, HRESULT, PCWSTR};
use windows::Win32::Foundation::{GlobalFree, HWND, LPARAM, TRUE};
use windows::Win32::System::Com::{
    CoTaskMemFree, IBindCtx, IDataObject, DVASPECT_CONTENT, FORMATETC, STGMEDIUM, STGMEDIUM_0,
    TYMED_HGLOBAL,
};
use windows::Win32::System::Memory::{
    GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE, GMEM_ZEROINIT,
};
use windows::Win32::System::Ole::{ReleaseStgMedium, CF_HDROP};
use windows::Win32::UI::Shell::Common::{ITEMIDLIST, STRRET};
use windows::Win32::UI::Shell::{
    AssocCreateForClasses, IContextMenu, IEnumIDList, IQueryAssociations, IShellFolder,
    IShellFolder_Impl, SHCreateDataObject, SHCreateDefaultContextMenu, SHGetDesktopFolder,
    SHParseDisplayName, ASSOCCLASS_PROGID_STR, ASSOCCLASS_SYSTEM_STR, ASSOCIATIONELEMENT,
    DEFCONTEXTMENU, DROPFILES, SHGDNF,
};

struct SelectionPidls(Vec<*mut ITEMIDLIST>);

impl Drop for SelectionPidls {
    fn drop(&mut self) {
        for pidl in &self.0 {
            unsafe {
                CoTaskMemFree(Some(*pidl as *const c_void));
            }
        }
    }
}

fn parse_selection(paths: &[String]) -> std::result::Result<(Vec<String>, SelectionPidls), String> {
    if paths.is_empty() {
        return Err("No paths provided".into());
    }
    let mut native_paths = Vec::with_capacity(paths.len());
    let mut pidls = SelectionPidls(Vec::with_capacity(paths.len()));
    for path in paths {
        let native = prepare_shell_path(path);
        if !Path::new(&native).exists() {
            return Err(format!("Path not found: {path}"));
        }
        let wide: Vec<u16> = std::ffi::OsStr::new(&native)
            .encode_wide()
            .chain(Some(0))
            .collect();
        let mut pidl = std::ptr::null_mut();
        unsafe { SHParseDisplayName(PCWSTR(wide.as_ptr()), None, &mut pidl, 0, None) }
            .map_err(|error| format!("Failed to resolve selection: {error}"))?;
        pidls.0.push(pidl);
        native_paths.push(native);
    }
    Ok((native_paths, pidls))
}

unsafe fn data_object(paths: &[String], pidls: &SelectionPidls) -> Result<IDataObject> {
    let ids: Vec<_> = pidls
        .0
        .iter()
        .map(|pidl| *pidl as *const ITEMIDLIST)
        .collect();
    let desktop_id = [0u16];
    let object: IDataObject = SHCreateDataObject(
        Some(desktop_id.as_ptr() as *const ITEMIDLIST),
        Some(&ids),
        None,
    )?;
    // CF_HDROP is required by legacy extensions such as archive programs.
    // Set it explicitly: the desktop data object can omit it for mixed parents.
    let mut names = Vec::<u16>::new();
    for path in paths {
        names.extend(std::ffi::OsStr::new(path).encode_wide());
        names.push(0);
    }
    names.push(0);
    let header_size = std::mem::size_of::<DROPFILES>();
    let global = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, header_size + names.len() * 2)?;
    let memory = GlobalLock(global);
    if memory.is_null() {
        let error = Error::from_win32();
        let _ = GlobalFree(global);
        return Err(error);
    }
    std::ptr::write_unaligned(
        memory as *mut DROPFILES,
        DROPFILES {
            pFiles: header_size as u32,
            fWide: TRUE,
            ..Default::default()
        },
    );
    std::ptr::copy_nonoverlapping(
        names.as_ptr() as *const u8,
        (memory as *mut u8).add(header_size),
        names.len() * 2,
    );
    let _ = GlobalUnlock(global);
    let format = FORMATETC {
        cfFormat: CF_HDROP.0,
        dwAspect: DVASPECT_CONTENT.0,
        lindex: -1,
        tymed: TYMED_HGLOBAL.0 as u32,
        ..Default::default()
    };
    let mut medium = STGMEDIUM {
        tymed: TYMED_HGLOBAL.0 as u32,
        u: STGMEDIUM_0 { hGlobal: global },
        pUnkForRelease: ManuallyDrop::new(None),
    };
    if let Err(error) = object.SetData(&format, &medium, true) {
        ReleaseStgMedium(&mut medium);
        return Err(error);
    }
    Ok(object)
}

pub(super) unsafe fn create_data_object(
    paths: &[String],
) -> std::result::Result<IDataObject, String> {
    let (paths, pidls) = parse_selection(paths)?;
    data_object(&paths, &pidls).map_err(|error| format!("Failed to create selection data: {error}"))
}

pub(super) unsafe fn create_context_menu(
    paths: &[String],
) -> std::result::Result<IContextMenu, String> {
    let (paths, mut pidls) = parse_selection(paths)?;
    let data = data_object(&paths, &pidls).map_err(|error| error.to_string())?;
    let mut class_names = BTreeSet::from(["AllFilesystemObjects".to_string()]);
    for path in &paths {
        if Path::new(path).is_dir() {
            class_names.extend(["Folder".to_string(), "Directory".to_string()]);
        } else {
            class_names.insert("*".to_string());
            if let Some(ext) = Path::new(path).extension() {
                class_names.insert(format!(".{}", ext.to_string_lossy().to_lowercase()));
            }
        }
    }
    let wide_classes: Vec<Vec<u16>> = class_names
        .iter()
        .map(|name| name.encode_utf16().chain(Some(0)).collect())
        .collect();
    let mut classes = Vec::new();
    for (name, wide) in class_names.iter().zip(&wide_classes) {
        classes.push(ASSOCIATIONELEMENT {
            ac: ASSOCCLASS_PROGID_STR,
            pszClass: PCWSTR(wide.as_ptr()),
            ..Default::default()
        });
        if name.starts_with('.') {
            classes.push(ASSOCIATIONELEMENT {
                ac: ASSOCCLASS_SYSTEM_STR,
                pszClass: PCWSTR(wide.as_ptr()),
                ..Default::default()
            });
        }
    }
    let associations: IQueryAssociations = AssocCreateForClasses(&classes)
        .map_err(|error| format!("Selection associations: {error}"))?;
    let association_info = associations.cast().map_err(|error| error.to_string())?;
    let count = pidls.0.len() as u32;
    let ids = pidls.0.as_mut_ptr();
    let folder: IShellFolder = SelectionFolder {
        desktop: SHGetDesktopFolder().map_err(|error| error.to_string())?,
        data,
        _pidls: pidls,
    }
    .into();
    let mut desktop_id = [0u16];
    let mut definition = DEFCONTEXTMENU {
        pidlFolder: desktop_id.as_mut_ptr() as *mut ITEMIDLIST,
        psf: ManuallyDrop::new(Some(folder)),
        cidl: count,
        apidl: ids,
        punkAssociationInfo: ManuallyDrop::new(Some(association_info)),
        ..Default::default()
    };
    let result = SHCreateDefaultContextMenu(&definition)
        .map_err(|error| format!("Combined context menu: {error}"));
    ManuallyDrop::drop(&mut definition.psf);
    ManuallyDrop::drop(&mut definition.punkAssociationInfo);
    result
}

#[implement(IShellFolder)]
struct SelectionFolder {
    desktop: IShellFolder,
    data: IDataObject,
    _pidls: SelectionPidls,
}

// Delegate namespace behavior to Windows. Only the data object is replaced;
// no extension is invoked individually and no temporary files are created.
#[allow(non_snake_case)]
impl IShellFolder_Impl for SelectionFolder_Impl {
    fn ParseDisplayName(
        &self,
        hwnd: HWND,
        pbc: Option<&IBindCtx>,
        name: &PCWSTR,
        eaten: *const u32,
        pidl: *mut *mut ITEMIDLIST,
        attributes: *mut u32,
    ) -> Result<()> {
        unsafe {
            (self.desktop.vtable().ParseDisplayName)(
                self.desktop.as_raw(),
                hwnd,
                pbc.map_or(std::ptr::null_mut(), Interface::as_raw),
                *name,
                eaten,
                pidl,
                attributes,
            )
            .ok()
        }
    }
    fn EnumObjects(&self, hwnd: HWND, flags: u32, items: *mut Option<IEnumIDList>) -> HRESULT {
        unsafe {
            (self.desktop.vtable().EnumObjects)(self.desktop.as_raw(), hwnd, flags, items as *mut _)
        }
    }
    fn BindToObject(
        &self,
        pidl: *const ITEMIDLIST,
        pbc: Option<&IBindCtx>,
        iid: *const GUID,
        result: *mut *mut c_void,
    ) -> Result<()> {
        unsafe {
            (self.desktop.vtable().BindToObject)(
                self.desktop.as_raw(),
                pidl,
                pbc.map_or(std::ptr::null_mut(), Interface::as_raw),
                iid,
                result,
            )
            .ok()
        }
    }
    fn BindToStorage(
        &self,
        pidl: *const ITEMIDLIST,
        pbc: Option<&IBindCtx>,
        iid: *const GUID,
        result: *mut *mut c_void,
    ) -> Result<()> {
        unsafe {
            (self.desktop.vtable().BindToStorage)(
                self.desktop.as_raw(),
                pidl,
                pbc.map_or(std::ptr::null_mut(), Interface::as_raw),
                iid,
                result,
            )
            .ok()
        }
    }
    fn CompareIDs(
        &self,
        param: LPARAM,
        first: *const ITEMIDLIST,
        second: *const ITEMIDLIST,
    ) -> HRESULT {
        unsafe { (self.desktop.vtable().CompareIDs)(self.desktop.as_raw(), param, first, second) }
    }
    fn CreateViewObject(
        &self,
        hwnd: HWND,
        iid: *const GUID,
        result: *mut *mut c_void,
    ) -> Result<()> {
        unsafe {
            (self.desktop.vtable().CreateViewObject)(self.desktop.as_raw(), hwnd, iid, result).ok()
        }
    }
    fn GetAttributesOf(
        &self,
        count: u32,
        ids: *const *const ITEMIDLIST,
        attributes: *mut u32,
    ) -> Result<()> {
        unsafe {
            (self.desktop.vtable().GetAttributesOf)(self.desktop.as_raw(), count, ids, attributes)
                .ok()
        }
    }
    fn GetUIObjectOf(
        &self,
        hwnd: HWND,
        count: u32,
        ids: *const *const ITEMIDLIST,
        iid: *const GUID,
        reserved: *const u32,
        result: *mut *mut c_void,
    ) -> Result<()> {
        unsafe {
            if !iid.is_null() && *iid == IDataObject::IID {
                self.data.query(iid, result).ok()
            } else {
                (self.desktop.vtable().GetUIObjectOf)(
                    self.desktop.as_raw(),
                    hwnd,
                    count,
                    ids,
                    iid,
                    reserved,
                    result,
                )
                .ok()
            }
        }
    }
    fn GetDisplayNameOf(
        &self,
        pidl: *const ITEMIDLIST,
        flags: SHGDNF,
        name: *mut STRRET,
    ) -> Result<()> {
        unsafe {
            (self.desktop.vtable().GetDisplayNameOf)(self.desktop.as_raw(), pidl, flags, name).ok()
        }
    }
    fn SetNameOf(
        &self,
        hwnd: HWND,
        pidl: *const ITEMIDLIST,
        name: &PCWSTR,
        flags: SHGDNF,
        result: *mut *mut ITEMIDLIST,
    ) -> Result<()> {
        unsafe {
            (self.desktop.vtable().SetNameOf)(
                self.desktop.as_raw(),
                hwnd,
                pidl,
                *name,
                flags,
                result,
            )
            .ok()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
    use windows::Win32::UI::Shell::{
        DragQueryFileW, IShellItemArray, SHCreateShellItemArrayFromDataObject, HDROP,
    };

    #[test]
    fn data_object_preserves_every_path_and_shell_id_with_duplicate_leaf_names() {
        unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok().unwrap();
            {
                let temp = tempfile::tempdir().unwrap();
                let first = temp.path().join("одна папка");
                let second = temp.path().join("другая папка");
                std::fs::create_dir(&first).unwrap();
                std::fs::create_dir(&second).unwrap();
                let files = [first.join("same.txt"), second.join("same.txt")];
                for file in &files {
                    std::fs::write(file, b"probe").unwrap();
                }
                let paths: Vec<String> = files
                    .iter()
                    .map(|file| file.to_string_lossy().replace('\\', "/"))
                    .collect();
                let object = create_data_object(&paths).unwrap();
                let format = FORMATETC {
                    cfFormat: CF_HDROP.0,
                    dwAspect: DVASPECT_CONTENT.0,
                    lindex: -1,
                    tymed: TYMED_HGLOBAL.0 as u32,
                    ..Default::default()
                };
                let mut medium = object.GetData(&format).unwrap();
                let drop = HDROP(medium.u.hGlobal.0);
                assert_eq!(DragQueryFileW(drop, u32::MAX, None), 2);
                for (index, path) in paths.iter().enumerate() {
                    let length = DragQueryFileW(drop, index as u32, None);
                    let mut wide = vec![0u16; length as usize + 1];
                    DragQueryFileW(drop, index as u32, Some(&mut wide));
                    assert_eq!(
                        String::from_utf16_lossy(&wide[..length as usize]),
                        prepare_shell_path(path)
                    );
                }
                ReleaseStgMedium(&mut medium);
                let items: IShellItemArray = SHCreateShellItemArrayFromDataObject(&object).unwrap();
                assert_eq!(items.GetCount().unwrap(), 2);
            }
            CoUninitialize();
        }
    }
}
