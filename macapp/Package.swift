// swift-tools-version:5.9
import PackageDescription

// Native macOS shell for App Store Manager.
//
// This builds a single executable that:
//   1. launches the embedded `asm-server` (a `bun build --compile` binary of
//      ../server.ts) on a free localhost port,
//   2. waits for it to come up, and
//   3. shows the web UI in a WKWebView window.
//
// SwiftPM produces only the bare executable; `scripts/build-app.sh` assembles
// the signed `.app`/`.dmg` around it with the server binary + built UI in
// Contents/Resources. macOS 13+ only (WKWebView + the AVFoundation stack the
// wider toolkit assumes).
let package = Package(
    name: "AppStoreManagerApp",
    platforms: [.macOS(.v13)],
    targets: [
        .executableTarget(
            name: "AppStoreManagerApp",
            path: "Sources/AppStoreManagerApp"
        )
    ]
)
