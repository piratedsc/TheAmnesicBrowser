fn main() {
    println!("cargo:rerun-if-changed=assets/app.ico");
    println!("cargo:rerun-if-changed=app.manifest");
    winresource::WindowsResource::new()
        .set_icon("assets/app.ico")
        .set_manifest_file("app.manifest")
        .set("ProductName", "The Amnesic Browser")
        .set("FileDescription", "The Amnesic Browser")
        .compile()
        .expect("Windows resources");
}
