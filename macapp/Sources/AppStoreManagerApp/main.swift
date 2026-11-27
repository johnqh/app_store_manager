import AppKit
import WebKit

// ─────────────────────────────────────────────────────────────────────────────
// App Store Manager — native macOS shell.
//
// Starts the bundled backend (`asm-server`, a compiled build of ../server.ts)
// on a free localhost port, waits for it, then renders its web UI in a
// WKWebView window. The user double-clicks one app; no terminal, no Bun, no
// git. Everything the backend does (reading projects, spawning the app_store
// scripts) still runs locally on this Mac — the window is just the front end.
// ─────────────────────────────────────────────────────────────────────────────

/// Pick a free TCP port by binding to port 0 and reading back what the kernel
/// assigned. Avoids clashing with a separately-running `bun run start` (4317).
func freePort() -> UInt16 {
    let fd = socket(AF_INET, SOCK_STREAM, 0)
    precondition(fd >= 0, "socket() failed")
    defer { close(fd) }

    var yes: Int32 = 1
    setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))

    var addr = sockaddr_in()
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_addr.s_addr = inet_addr("127.0.0.1")
    addr.sin_port = 0  // ask the kernel for any free port

    let bound = withUnsafePointer(to: &addr) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
            bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
        }
    }
    precondition(bound == 0, "bind() failed")

    var len = socklen_t(MemoryLayout<sockaddr_in>.size)
    withUnsafeMutablePointer(to: &addr) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
            _ = getsockname(fd, $0, &len)
        }
    }
    return UInt16(bigEndian: addr.sin_port)
}

/// Locate a bundled resource, preferring an env override (used for `swift run`
/// in dev, where there is no .app bundle) over Contents/Resources.
func resource(envKey: String, bundleName: String) -> String? {
    if let override = ProcessInfo.processInfo.environment[envKey], !override.isEmpty {
        return override
    }
    return Bundle.main.resourceURL?.appendingPathComponent(bundleName).path
}

final class ServerController {
    private let process = Process()
    let url: URL

    init() {
        let port = freePort()
        self.url = URL(string: "http://127.0.0.1:\(port)/")!

        guard let serverBin = resource(envKey: "ASM_SERVER_BIN", bundleName: "asm-server") else {
            fatalError("asm-server binary not found (set ASM_SERVER_BIN for dev runs)")
        }
        let distDir = resource(envKey: "ASM_DIST_DIR", bundleName: "dist") ?? ""

        process.executableURL = URL(fileURLWithPath: serverBin)
        var env = ProcessInfo.processInfo.environment
        env["PORT"] = String(port)
        if !distDir.isEmpty { env["ASM_DIST_DIR"] = distDir }
        process.environment = env
    }

    func start() throws {
        try process.run()
    }

    /// Block until the backend answers on its port, or give up after `timeout`.
    func waitUntilReady(timeout: TimeInterval = 20) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        let probe = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 1)
        while Date() < deadline {
            let sem = DispatchSemaphore(value: 0)
            var ok = false
            let task = URLSession.shared.dataTask(with: probe) { _, response, _ in
                if let http = response as? HTTPURLResponse, http.statusCode < 500 { ok = true }
                sem.signal()
            }
            task.resume()
            _ = sem.wait(timeout: .now() + 1.5)
            if ok { return true }
            Thread.sleep(forTimeInterval: 0.25)
        }
        return false
    }

    func stop() {
        if process.isRunning { process.terminate() }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate {
    private var window: NSWindow!
    private var webView: WKWebView!
    private let server = ServerController()

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        if #available(macOS 13.3, *) {
            webView.isInspectable = true  // allow Web Inspector for debugging
        }

        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1200, height: 820),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "App Store Manager"
        window.center()
        window.setFrameAutosaveName("AppStoreManagerMainWindow")
        window.contentView = webView
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        do {
            try server.start()
        } catch {
            presentFatal("Could not start the backend: \(error.localizedDescription)")
            return
        }

        // Probe off the main thread so the window paints while we wait.
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self else { return }
            let ready = self.server.waitUntilReady()
            DispatchQueue.main.async {
                if ready {
                    self.webView.load(URLRequest(url: self.server.url))
                } else {
                    self.presentFatal("The backend did not start in time.")
                }
            }
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }

    func applicationWillTerminate(_ notification: Notification) {
        server.stop()
    }

    private func presentFatal(_ message: String) {
        let alert = NSAlert()
        alert.messageText = "App Store Manager"
        alert.informativeText = message
        alert.alertStyle = .critical
        alert.addButton(withTitle: "Quit")
        alert.runModal()
        NSApp.terminate(nil)
    }

    // Minimal menu so Cmd+Q / Cmd+R / Cmd+W behave like a real Mac app.
    private func buildMenu() {
        let mainMenu = NSMenu()

        let appItem = NSMenuItem()
        mainMenu.addItem(appItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "About App Store Manager", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit App Store Manager", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu

        let viewItem = NSMenuItem()
        mainMenu.addItem(viewItem)
        let viewMenu = NSMenu(title: "View")
        viewMenu.addItem(withTitle: "Reload", action: #selector(reload), keyEquivalent: "r")
        viewMenu.addItem(withTitle: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        viewItem.submenu = viewMenu

        NSApp.mainMenu = mainMenu
    }

    @objc private func reload() {
        webView.reload()
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
