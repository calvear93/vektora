//! Asks the entry as the file manager does, for a check by hand: what it says, and, with
//! `--run`, what it does.
//!
//!     cargo run --example ask -- <path> [--run]

use windows::core::{HSTRING, GUID};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_LOCAL_SERVER, COINIT_APARTMENTTHREADED,
};
use windows::Win32::UI::Shell::{
    IExplorerCommand, IShellItem, IShellItemArray, SHCreateItemFromParsingName,
    SHCreateShellItemArrayFromShellItem,
};

fn main() -> windows::core::Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let class = GUID::from_u128(0x6b1f0c4e_52a7_4d0f_9a3b_d0b47c0e28d1);

    // SAFETY: plain calls to the system, in the thread that started it
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;

        let entry: IExplorerCommand = CoCreateInstance(&class, None, CLSCTX_LOCAL_SERVER)?;
        let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(&args[0]), None)?;
        let items: IShellItemArray = SHCreateShellItemArrayFromShellItem(&item)?;

        println!("title {}", entry.GetTitle(&items)?.to_string().unwrap());
        println!("icon {:?}", entry.GetIcon(&items).map(|icon| icon.to_string().unwrap()));
        println!("state {}", entry.GetState(&items, true)?);

        if args.iter().any(|arg| arg == "--run") {
            entry.Invoke(&items, None)?;
            println!("started");
        }
    }

    Ok(())
}
