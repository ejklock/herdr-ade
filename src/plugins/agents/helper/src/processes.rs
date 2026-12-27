//! What the system says of a process beside its start: the files it has open, by path, and the processes it started. On
//! Linux they are the links of `/proc/<pid>/fd` and the numbers in `/proc/<pid>/task/<thread>/children`, on macOS what
//! `libproc` answers. Open files are told of a process of the helper's own user only. No system is asked on Windows,
//! where neither is known.

#[cfg(any(target_os = "linux", target_os = "macos"))]
use std::path::PathBuf;

/// How the C library of macOS is asked about a process (`libproc.h`, `sys/proc_info.h`).
#[cfg(target_os = "macos")]
mod system {
    use std::ffi::{c_int, c_void};

    pub const PROC_PPID_ONLY: u32 = 6;
    pub const PROC_PIDLISTFDS: c_int = 1;
    pub const PROC_PIDFDVNODEPATHINFO: c_int = 2;
    pub const PROX_FDTYPE_VNODE: u32 = 1;

    /// `struct proc_fdinfo`: a descriptor and what kind of thing it is open on.
    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    pub struct Descriptor {
        pub number: i32,
        pub kind: u32,
    }

    /// `struct vnode_fdinfowithpath`: 24 bytes on the descriptor and 152 on the file, then its path (`MAXPATHLEN`).
    #[repr(C, align(8))]
    pub struct FileInfo {
        pub about: [u8; 176],
        pub path: [u8; 1024],
    }

    unsafe extern "C" {
        pub fn proc_listpids(kind: u32, of: u32, buffer: *mut c_void, size: c_int) -> c_int;
        pub fn proc_pidinfo(pid: c_int, flavor: c_int, argument: u64, buffer: *mut c_void, size: c_int) -> c_int;
        pub fn proc_pidfdinfo(pid: c_int, descriptor: c_int, flavor: c_int, buffer: *mut c_void, size: c_int) -> c_int;
    }
}

/// The most descriptors asked about; a process with more has the rest left out.
#[cfg(target_os = "macos")]
const MOST_DESCRIPTORS: usize = 4096;

/// The descriptors of `pid`; none when the system refuses, as for another user's process.
#[cfg(target_os = "macos")]
fn descriptors(pid: i32) -> Vec<system::Descriptor> {
    let mut found = vec![system::Descriptor::default(); MOST_DESCRIPTORS];
    let Ok(size) = i32::try_from(size_of_val(found.as_slice())) else {
        return Vec::new();
    };
    // SAFETY: the buffer is writable for `size` bytes, which is all the call may write, and every pattern of bytes is a
    // descriptor.
    let written = unsafe { system::proc_pidinfo(pid, system::PROC_PIDLISTFDS, 0, found.as_mut_ptr().cast(), size) };
    found.truncate(usize::try_from(written).unwrap_or(0) / size_of::<system::Descriptor>());
    found
}

/// The path of the file a descriptor of `pid` is open on; none when it was closed meanwhile or has no path.
#[cfg(target_os = "macos")]
fn path_of(pid: i32, descriptor: i32) -> Option<PathBuf> {
    use std::os::unix::ffi::OsStrExt;
    let mut info = system::FileInfo { about: [0; 176], path: [0; 1024] };
    let size = i32::try_from(size_of::<system::FileInfo>()).ok()?;
    // SAFETY: `info` is writable for `size` bytes, which is all the call may write, and every pattern of bytes is one.
    let written = unsafe { system::proc_pidfdinfo(pid, descriptor, system::PROC_PIDFDVNODEPATHINFO, (&raw mut info).cast(), size) };
    if written != size {
        return None;
    }
    let end = info.path.iter().position(|byte| *byte == 0)?;
    (end > 0).then(|| PathBuf::from(std::ffi::OsStr::from_bytes(&info.path[..end])))
}

/// The paths of the files `pid` has open, in the order of its descriptors.
#[cfg(target_os = "macos")]
pub(crate) fn of(pid: u64) -> Vec<PathBuf> {
    let Ok(pid) = i32::try_from(pid) else {
        return Vec::new();
    };
    let files = descriptors(pid).into_iter().filter(|descriptor| descriptor.kind == system::PROX_FDTYPE_VNODE);
    files.filter_map(|descriptor| path_of(pid, descriptor.number)).collect()
}

/// The most processes one started that are asked about.
#[cfg(target_os = "macos")]
const MOST_CHILDREN: usize = 256;

/// The processes `pid` started that still run.
#[cfg(target_os = "macos")]
pub(crate) fn started_by(pid: u64) -> Vec<u64> {
    let mut found = vec![0_i32; MOST_CHILDREN];
    let (Ok(parent), Ok(size)) = (u32::try_from(pid), i32::try_from(size_of_val(found.as_slice()))) else {
        return Vec::new();
    };
    // SAFETY: the buffer is writable for `size` bytes, which is all the call may write, and every pattern of bytes is a
    // number.
    let written = unsafe { system::proc_listpids(system::PROC_PPID_ONLY, parent, found.as_mut_ptr().cast(), size) };
    found.truncate(usize::try_from(written).unwrap_or(0) / size_of::<i32>());
    found.into_iter().filter_map(|child| u64::try_from(child).ok().filter(|child| *child != 0)).collect()
}

/// The processes the threads in a folder laid out like `/proc/<pid>/task` started; none where the kernel does not list
/// them.
#[cfg(target_os = "linux")]
pub(crate) fn started_in(threads: &std::path::Path) -> Vec<u64> {
    let Ok(entries) = std::fs::read_dir(threads) else {
        return Vec::new();
    };
    let lists = entries.filter_map(|entry| std::fs::read_to_string(entry.ok()?.path().join("children")).ok());
    lists.flat_map(|list| list.split_ascii_whitespace().filter_map(|pid| pid.parse().ok()).collect::<Vec<u64>>()).collect()
}

/// The targets of the links in a folder laid out like `/proc/<pid>/fd`; one closed meanwhile is left out.
#[cfg(target_os = "linux")]
pub(crate) fn in_folder(folder: &std::path::Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(folder) else {
        return Vec::new();
    };
    entries.filter_map(|entry| std::fs::read_link(entry.ok()?.path()).ok()).collect()
}
