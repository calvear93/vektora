//! The icon of a program, as the system draws it: what a profile that runs something
//! the interface has no drawing for is told by. Windows only; elsewhere there is none.

use std::path::{Path, PathBuf};

/// The side of the icon, in pixels: sharp at the sizes the interface draws it, zoomed.
#[cfg(windows)]
const SIDE: i32 = 48;

/// The icon of a program as the address of an image (`data:image/png;base64,…`);
/// `None` when it has none, or it cannot be read.
pub fn of(program: &Path) -> Option<String> {
    let (side, pixels) = pixels(program)?;

    data_url(side, &pixels)
}

/// The program a command names, found in PATH or given whole.
pub fn locate(command: &str) -> Option<PathBuf> {
    which::which(crate::harness::expand(command)).ok()
}

/// A square image of RGBA pixels as a PNG in a `data:` address.
fn data_url(side: u32, rgba: &[u8]) -> Option<String> {
    use base64::Engine;

    let mut file = Vec::new();
    let mut encoder = png::Encoder::new(&mut file, side, side);

    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);

    let mut writer = encoder.write_header().ok()?;

    writer.write_image_data(rgba).ok()?;
    writer.finish().ok()?;

    Some(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(&file)
    ))
}

#[cfg(not(windows))]
fn pixels(_program: &Path) -> Option<(u32, Vec<u8>)> {
    None
}

/// The pixels of the first icon of a program, as RGBA from the top.
#[cfg(windows)]
fn pixels(program: &Path) -> Option<(u32, Vec<u8>)> {
    use std::os::windows::ffi::OsStrExt;
    use std::ptr::null_mut;

    use windows_sys::Win32::Graphics::Gdi::{DeleteObject, GetDC, ReleaseDC};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        DestroyIcon, GetIconInfo, PrivateExtractIconsW, HICON, ICONINFO,
    };

    /// The longest path the system takes here, its end included.
    const MAX_PATH: usize = 260;

    let path: Vec<u16> = program.as_os_str().encode_wide().chain([0]).collect();

    if path.len() > MAX_PATH {
        return None;
    }

    // the system may read the whole buffer it documents
    let mut name = [0u16; MAX_PATH];

    name[..path.len()].copy_from_slice(&path);

    // SAFETY: every pointer is to a value that lives through its call, and each
    // handle the system gives is let go of once, here.
    unsafe {
        let mut icon: HICON = null_mut();
        let found =
            PrivateExtractIconsW(name.as_ptr(), 0, SIDE, SIDE, &mut icon, null_mut(), 1, 0);

        // `u32::MAX` says the file was not found
        if found == 0 || found == u32::MAX || icon.is_null() {
            return None;
        }

        let mut info: ICONINFO = std::mem::zeroed();
        let mut image = None;

        if GetIconInfo(icon, &mut info) != 0 {
            let screen = GetDC(null_mut());

            // an icon of one colour has no bitmap of colours: none is that old here
            if !info.hbmColor.is_null() {
                image = bitmap(screen, info.hbmColor).map(|mut colors| {
                    // an icon with no transparency of its own keeps it in its mask
                    if colors.chunks_exact(4).all(|pixel| pixel[3] == 0) {
                        let mask = bitmap(screen, info.hbmMask).unwrap_or_default();

                        for (at, pixel) in colors.chunks_exact_mut(4).enumerate() {
                            let is_hidden = mask.get(at * 4).is_some_and(|value| *value != 0);

                            pixel[3] = if is_hidden { 0 } else { 255 };
                        }
                    }

                    colors
                });
                DeleteObject(info.hbmColor);
            }
            if !info.hbmMask.is_null() {
                DeleteObject(info.hbmMask);
            }
            ReleaseDC(null_mut(), screen);
        }

        DestroyIcon(icon);

        image.map(|pixels| (SIDE as u32, pixels))
    }
}

/// The pixels of a bitmap of the size asked for, as RGBA from the top.
///
/// # Safety
///
/// Both handles must be valid.
#[cfg(windows)]
unsafe fn bitmap(
    screen: windows_sys::Win32::Graphics::Gdi::HDC,
    handle: windows_sys::Win32::Graphics::Gdi::HBITMAP,
) -> Option<Vec<u8>> {
    use windows_sys::Win32::Graphics::Gdi::{
        GetDIBits, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
    };

    let mut pixels = vec![0u8; (SIDE * SIDE * 4) as usize];
    let mut info: BITMAPINFO = std::mem::zeroed();

    info.bmiHeader = BITMAPINFOHEADER {
        biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: SIDE,
        // negative: the first row is the one at the top
        biHeight: -SIDE,
        biPlanes: 1,
        biBitCount: 32,
        biCompression: BI_RGB,
        ..std::mem::zeroed()
    };

    let rows = GetDIBits(
        screen,
        handle,
        0,
        SIDE as u32,
        pixels.as_mut_ptr().cast(),
        &mut info,
        DIB_RGB_COLORS,
    );

    if rows != SIDE {
        return None;
    }

    // the system gives blue first
    for pixel in pixels.chunks_exact_mut(4) {
        pixel.swap(0, 2);
    }

    Some(pixels)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_image_is_given_as_the_address_of_a_png() {
        use base64::Engine;

        let url = data_url(1, &[255, 0, 0, 255]).unwrap();
        let file = base64::engine::general_purpose::STANDARD
            .decode(url.strip_prefix("data:image/png;base64,").unwrap())
            .unwrap();

        assert!(file.starts_with(&[0x89, b'P', b'N', b'G']));
        // fewer pixels than its size is no image
        assert_eq!(data_url(2, &[0; 4]), None);
    }

    #[test]
    fn what_is_no_program_has_no_icon() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("notes.txt");

        std::fs::write(&file, "nothing").unwrap();

        assert_eq!(of(&file), None);
        assert_eq!(of(&dir.path().join("gone.exe")), None);
        assert_eq!(locate("vektora-no-such-tool"), None);
    }

    #[cfg(windows)]
    #[test]
    fn a_program_of_windows_gives_an_icon_that_is_not_blank() {
        let explorer = Path::new(&std::env::var("WINDIR").unwrap()).join("explorer.exe");
        let (side, pixels) = pixels(&explorer).unwrap();

        assert_eq!(pixels.len(), (side * side * 4) as usize);
        assert!(pixels.chunks_exact(4).any(|pixel| pixel[3] == 255));
        assert!(pixels.chunks_exact(4).any(|pixel| pixel[3] == 0));
        assert!(of(&explorer).unwrap().starts_with("data:image/png;base64,"));
    }
}
