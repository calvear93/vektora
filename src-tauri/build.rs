fn main() {
    // the icon goes inside the program, and the build of Tauri does not look at it: with
    // another one drawn, the program would keep the old one
    println!("cargo:rerun-if-changed=icons");
    tauri_build::build();
}
