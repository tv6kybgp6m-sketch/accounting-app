import Cocoa
import WebKit
import Network
import Foundation
import UniformTypeIdentifiers

// MARK: - 路径常量
let ICLOUD_BASE = ("~/Library/Mobile Documents/com~apple~CloudDocs" as NSString).expandingTildeInPath
let ICLOUD_DIR_NAME = "记账本"
// v1.42.2 起 iCloud 只保留固定一份 bookkeeping-sync.json，每次改动原子覆盖（回到 v1.41.78 之前）。
// 下面两个常量只为"11-25 到 12-16 之间按天命名留下的老文件仍然要能读"：
//   · 2026-11-25-记账本.json          ← v1.41.79 起
//   · bookkeeping-sync-2026-11-25.json ← v1.41.78 那一版（同前缀，走 SYNC_PREFIX）
// 历史文件不删不改名；要清理请用户在 Finder 里自己确认后处理。
let SYNC_FILENAME = "bookkeeping-sync.json"
let SYNC_PREFIX = "bookkeeping-sync"
let SYNC_SUFFIX_DATED = "-记账本.json"

func icloudDirURL() -> URL {
    return URL(fileURLWithPath: (ICLOUD_BASE as NSString).appendingPathComponent(ICLOUD_DIR_NAME))
}

// 这个文件名是不是"同步用的那份账本"。三种都算（v1.42.2 起写的是第三种，前两种只用于兼容旧文件）：
//   · 2026-11-25-记账本.json          ← v1.41.79 起
//   · bookkeeping-sync-2026-11-25.json ← v1.41.78 那一版
//   · bookkeeping-sync.json            ← 更早的固定名，也是现在写回的那一份
// 别的 json（手机导出的、用户自己放的）不算，免得把它们当成"当前那份"。
func isICloudSyncFileName(_ name: String) -> Bool {
    guard name.lowercased().hasSuffix(".json") else { return false }
    if name.hasPrefix(SYNC_PREFIX) { return true }
    guard name.hasSuffix(SYNC_SUFFIX_DATED) else { return false }
    // 剩下这段必须是 YYYY-MM-DD 才能认（避免把「随便什么-记账本.json」当成同步文件）
    let datePart = String(name.dropLast(SYNC_SUFFIX_DATED.count))
    if datePart.count != 10 { return false }
    let chars = Array(datePart)
    for (i, c) in chars.enumerated() {
        if i == 4 || i == 7 { if c != "-" { return false } }
        else if !c.isNumber { return false }
    }
    return true
}

// 目录里所有同步用的账本文件（含老的固定名），按修改时间从新到旧
func icloudSyncFiles() -> [URL] {
    let dir = icloudDirURL()
    guard let files = try? FileManager.default.contentsOfDirectory(
        at: dir, includingPropertiesForKeys: [.contentModificationDateKey]) else { return [] }
    let mtime: (URL) -> Date = { url in
        (try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
    }
    return files
        .filter { isICloudSyncFileName($0.lastPathComponent) }
        .sorted { mtime($0) > mtime($1) }
}
func backupsDirURL() -> URL {
    let base = NSSearchPathForDirectoriesInDomains(.applicationSupportDirectory, .userDomainMask, true)[0]
    return URL(fileURLWithPath: (base as NSString).appendingPathComponent("记账本/backups"))
}

// MARK: - 注入到网页的桥接脚本（定义 window.electronAPI）
let BRIDGE_JS = """
(function () {
  function makeNative() {
    var api = {
      isElectron: true,
      _seq: 0,
      _pending: {},
      _call: function (method, args) {
        return new Promise(function (resolve, reject) {
          var id = ++api._seq;
          api._pending[id] = { resolve: resolve, reject: reject };
          window.webkit.messageHandlers.native.postMessage({ id: id, method: method, args: args || [] });
        });
      },
      saveFile: function (opts) { return api._call('saveFile', [opts]); },
      openFile: function (opts) { return api._call('openFile', [opts]); },
      listBackups: function () { return api._call('listBackups', []); },
      openBackupFolder: function () { return api._call('openBackupFolder', []); },
      writeSnapshot: function (text) { return api._call('writeSnapshot', [text]); },
      icloud: {
        isAvailable: function () { return api._call('icloud.isAvailable', []); },
        readData: function () { return api._call('icloud.readData', []); },
        readAll: function () { return api._call('icloud.readAll', []); },
        writeData: function (p, e, name) { return api._call('icloud.writeData', name ? [p, e, name] : [p, e]); },
        onFileChange: function (cb) { window.__icloudChangeCb = cb; return api._call('icloud.onFileChange', []); }
      }
    };
    return api;
  }
  window.electronAPI = makeNative();
  window.__resolveNative = function (id, ok, result) {
    var p = window.electronAPI._pending[id];
    if (!p) return;
    delete window.electronAPI._pending[id];
    if (ok) p.resolve(result); else p.reject(new Error(result));
  };
  window.__icloudFileChanged = function (content) {
    if (typeof window.__icloudChangeCb === 'function') window.__icloudChangeCb(content);
  };
  window.__importJSON = function (text) {
    function go() { if (typeof window.applyImportedJSON === 'function') window.applyImportedJSON(text); }
    if (typeof window.applyImportedJSON === 'function') go();
    else setTimeout(go, 600);
  };
})();
"""

// MARK: - AppDelegate
class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    var window: NSWindow!
    var webView: WKWebView!
    var server: MiniHTTPServer!
    var pendingImportPath: String?
    var icloudSource: DispatchSourceFileSystemObject?
    var lastIcloudContent: String?
    var snapshotTimer: Timer?
    var lastSnapshotContent: String?   // 上一次已落盘快照的内容；内容没变就跳过，避免攒一堆一模一样的
    var lastPushedContent: String?     // v1.42.2：网页最近一次推来的当前存档（Timer / 退出兜底用）
    var lastSnapshotStatus: [String: Any]?  // v1.42.2：上次留档结果，回报给「备份历史」显示

    func applicationDidFinishLaunching(_ notification: Notification) {
        let bundle = Bundle.main
        let resourcesURL = bundle.resourceURL!
        try? FileManager.default.createDirectory(at: backupsDirURL(), withIntermediateDirectories: true)
        primeSnapshotBaseline()

        // 本地服务器（localhost 源，localStorage 才能持久化）
        server = MiniHTTPServer(root: resourcesURL)
        let port: UInt16
        // v1.41.74：端口固定 8731。启动失败（端口被占用）时不能再 fatalError 闪退、
        // 也不能偷偷换端口打开一个空账本 —— 明确告诉用户发生了什么。
        do {
            port = try server.start()
        } catch {
            let a = NSAlert()
            a.alertStyle = .critical
            a.messageText = "打不开记账本"
            a.informativeText = (error as NSError).localizedDescription
                + "\n\n你的账本数据还在，这个提示只是说明本机端口被另一个实例占着。"
            a.addButton(withTitle: "好")
            a.runModal()
            NSApp.terminate(nil)
            return
        }

        let config = WKWebViewConfiguration()
        let uc = WKUserContentController()
        config.userContentController = uc
        if #available(macOS 11.3, *) {
            config.preferences.isTextInteractionEnabled = true
        }
        // 这里原来用 KVC 设了 allowFileAccessFromFileURLs / allowUniversalAccessFromFileURLs。
        // 那两个是 WebKit 的私有设置，既是私有 API，又会在新系统上把主线程卡死；
        // 而且页面现在走 http://127.0.0.1（正常 http 源）加载，本来就不需要 file:// 的放行。
        uc.add(self, name: "native")
        uc.addUserScript(WKUserScript(source: BRIDGE_JS, injectionTime: .atDocumentStart, forMainFrameOnly: false))

        let rect = NSRect(x: 0, y: 0, width: 1180, height: 820)
        webView = WKWebView(frame: rect, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.customUserAgent = "BookkeepingMacApp/1.42.10"

        window = NSWindow(contentRect: rect, styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "记账本 Bookkeeping"
        // v1.42.8：左右两块铺满整个窗口（全高侧栏 + 透明标题栏）。
        // 网页内容顶到窗口最上，系统红绿灯浮在左上角；标题文字藏掉，
        // 改由网页顶栏显示当前页面名，跟红绿灯同一排 —— 不再多占一条系统标题栏。
        window.styleMask.insert(.fullSizeContentView)
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.contentView = webView
        // v1.39.90：窗口可以拉大拉小 —— 网页那边把 1200×780 的上限放开了，
        // 这里只要保证内容跟着窗口走（contentView 本来就会跟着，再显式写一次更保险）。
        webView.autoresizingMask = [.width, .height]
        // 最小尺寸：缩得太小的话侧边栏 + 内容会挤成一团，排版就散了
        window.contentMinSize = NSSize(width: 880, height: 580)
        // 记住用户上次拉的大小（自己做，不用 setFrameAutosaveName ——
        // 那个和下面 isRestorable = false 在某些系统版本上会互相打架）
        let savedW = UserDefaults.standard.double(forKey: "BookkeepingWindowWidth")
        let savedH = UserDefaults.standard.double(forKey: "BookkeepingWindowHeight")
        if savedW >= 880, savedH >= 580 {
            window.setContentSize(NSSize(width: savedW, height: savedH))
        }
        window.center()
        window.delegate = self
        window.makeKeyAndOrderFront(nil)
        // 关掉「窗口/会话恢复」（v1.39.26 修，关键）。
        // macOS 的 App State Restore 会把上一轮的窗口连同 WKWebView 的页面文档一起还原，
        // 那一轮里 document 早就 complete、DOMContentLoaded 早 fire 完了 —— 网页的
        // DOMContentLoaded 监听器永远不触发，init() 一次都跑不起来，
        // 表现成「更新了新版本、界面看着正常，但数据逻辑全没启动」。
        // 关掉恢复，每次启动都是干净的一次加载。
        window.isRestorable = false

        let startURL = URL(string: "http://127.0.0.1:\(port)/index.html")!
        webView.load(URLRequest(url: startURL))

        if let p = pendingImportPath { pendingImportPath = nil; importFile(at: p) }
        startICloudWatcher()
        snapshotTimer = Timer.scheduledTimer(withTimeInterval: 600, repeats: true) { [weak self] _ in self?.snapshot() }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if let p = pendingImportPath { pendingImportPath = nil; importFile(at: p) }
    }

    // v1.39.90：用户拉过窗口之后，把新的大小记下来，下次启动照着来
    func windowDidResize(_ notification: Notification) {
        guard let w = window else { return }
        UserDefaults.standard.set(Double(w.frame.width), forKey: "BookkeepingWindowWidth")
        UserDefaults.standard.set(Double(w.frame.height), forKey: "BookkeepingWindowHeight")
    }

    // MARK: JS 对话框（prompt / confirm / alert）
    // AppDelegate 虽声明了 WKUIDelegate，若不实现下面三个方法，原生 App 里
    // window.prompt / confirm / alert 会静默失败（prompt 直接返回 null），
    // 表现成「添加成员点了没反应」。这里用 NSAlert 把网页的对话框搬成原生弹窗。
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = "记账本"
        alert.informativeText = message
        alert.alertStyle = .informational
        alert.addButton(withTitle: "好")
        alert.runModal()
        completionHandler()
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = "记账本"
        alert.informativeText = message
        alert.alertStyle = .informational
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        let ok = alert.runModal() == .alertFirstButtonReturn
        completionHandler(ok)
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let alert = NSAlert()
        alert.messageText = "记账本"
        alert.informativeText = prompt
        alert.alertStyle = .informational
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 260, height: 24))
        field.stringValue = defaultText ?? ""
        field.placeholderString = defaultText
        field.bezelStyle = .roundedBezel
        alert.accessoryView = field
        let ok = alert.runModal() == .alertFirstButtonReturn
        completionHandler(ok ? field.stringValue : nil)
    }

    // MARK: 文件关联（双击 .json 导入）
    func application(_ sender: NSApplication, openFile filename: String) -> Bool {
        importFile(at: filename); return true
    }
    func application(_ app: NSApplication, open urls: [URL]) {
        for u in urls where u.isFileURL { importFile(at: u.path) }
    }

    func importFile(at path: String) {
        guard FileManager.default.fileExists(atPath: path) else { return }
        if webView == nil { pendingImportPath = path; return }
        do {
            let content = try String(contentsOfFile: path, encoding: .utf8)
            // 文件正文是一段 JSON 文本，这里要的是"把它当成字符串字面量"内联进 JS，
            // 所以必须走 jsonLiteral（裸字符串直接喂 JSONSerialization 会抛异常崩掉进程）。
            let literal = jsonLiteral(content)
            webView.evaluateJavaScript("window.__importJSON(\(literal));", completionHandler: nil)
        } catch {
            let lit = jsonLiteral("读取文件失败：\(error.localizedDescription)")
            webView.evaluateJavaScript("window.__importJSON(\(lit));", completionHandler: nil)
        }
    }

    // MARK: 原生消息桥
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let dict = message.body as? [String: Any],
              let id = dict["id"] as? Int,
              let method = dict["method"] as? String else { return }
        let args = dict["args"] as? [Any] ?? []
        DispatchQueue.main.async { self.handle(method: method, args: args, id: id) }
    }

    // 把任意值收敛成"一定能被 JSON 序列化"的形式。
    // ⚠️ JSONSerialization 遇到裸字符串 / 裸 Bool / NSNull 这类非容器顶层值会抛 ObjC 异常，
    // 而 try? 只抓 Swift 错误、抓不住异常 —— 异常会一路冒泡到顶层把进程 abort。
    // 网页启动后第一次调 icloud.isAvailable()（返回裸 true）就会踩到，
    // 表现成"图标一闪、窗口永远不出现"，所以这里一律带 .fragmentsAllowed 并降级未知类型。
    func jsonLiteral(_ value: Any) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: jsonSafeValue(value), options: [.fragmentsAllowed]),
              let str = String(data: data, encoding: .utf8) else { return "null" }
        return str
    }

    func jsonSafeValue(_ v: Any) -> Any {
        switch v {
        case let s as String: return s
        case let b as Bool: return b
        case let n as NSNumber: return n
        case is NSNull: return NSNull()
        case let a as [Any]: return a.map { jsonSafeValue($0) }
        case let d as [String: Any]:
            var out: [String: Any] = [:]
            for (k, val) in d { out[k] = jsonSafeValue(val) }
            return out
        default:
            if JSONSerialization.isValidJSONObject(v) { return v }
            return String(describing: v)
        }
    }

    func respond(id: Int, ok: Bool, result: Any) {
        let json = jsonLiteral(result)
        let js = "window.__resolveNative(\(id), \(ok ? "true" : "false"), \(json));"
        webView?.evaluateJavaScript(js, completionHandler: nil)
    }

    func handle(method: String, args: [Any], id: Int) {
        switch method {
        case "saveFile":
            saveFile(args: args, id: id)
        case "openFile":
            openFile(args: args, id: id)
        case "listBackups":
            listBackups(id: id)
        case "openBackupFolder":
            openBackupFolder(id: id)
        case "writeSnapshot":
            writeSnapshot(args: args, id: id)
        case "icloud.isAvailable":
            respond(id: id, ok: true, result: icloudAvailable())
        case "icloud.readData":
            respond(id: id, ok: true, result: readICloud() ?? NSNull())
        case "icloud.readAll":
            respond(id: id, ok: true, result: readICloudAll())
        case "icloud.writeData":
            writeICloud(args: args, id: id)
        case "icloud.onFileChange":
            respond(id: id, ok: true, result: "ok")
        default:
            respond(id: id, ok: false, result: "未知方法：\(method)")
        }
    }

    // MARK: 具体能力
    func saveFile(args: [Any], id: Int) {
        let opts = args.first as? [String: Any] ?? [:]
        let name = (opts["name"] as? String) ?? "导出.json"
        let base64 = opts["base64"] as? String ?? ""
        let panel = NSSavePanel()
        panel.nameFieldStringValue = name
        // 用原始扩展名过滤（allowedFileTypes），不要用 allowedContentTypes(UTType)：
        // 系统里 .enc 没有注册 UTI，allowedContentTypes 不会包含 enc，保存面板就会把
        // 「xxx.xlsx.enc」强行追加成「xxx.xlsx.enc.json」。allowedFileTypes 按后缀原始字符串匹配可正确保留。
        // 同时把文件名自己的后缀也加进允许列表，避免面板再追加任何东西。
        let ext = (name as NSString).pathExtension.lowercased()
        var allowed = ["xlsx", "json", "enc"]
        if !ext.isEmpty && !allowed.contains(ext) { allowed.append(ext) }
        panel.allowedFileTypes = allowed
        if panel.runModal() == .OK, let url = panel.url, let data = Data(base64Encoded: base64) {
            try? data.write(to: url)
            respond(id: id, ok: true, result: url.path)
        } else {
            respond(id: id, ok: true, result: "cancelled")
        }
    }

    func openFile(args: [Any], id: Int) {
        let opts = args.first as? [String: Any] ?? [:]
        let exts = (opts["extensions"] as? [String]) ?? ["json"]
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        // 用原始扩展名过滤，而不是 UTType：系统里 .enc 没有注册 UTI，
        // 用 allowedContentTypes + UTType(filenameExtension:) 会被 compactMap 丢掉，
        // 导致 .xlsx.enc 这种双扩展名文件在文件框里被灰掉、选不了。
        // allowedFileTypes 按 pathExtension 原始字符串匹配，.xlsx.enc 的扩展名是 enc，能正确放行。
        panel.allowedFileTypes = exts
        if panel.runModal() == .OK, let url = panel.url {
            if let data = try? Data(contentsOf: url),
               let encoded = data.base64EncodedString().data(using: .utf8),
               let b64Str = String(data: encoded, encoding: .utf8) {
                respond(id: id, ok: true, result: ["name": url.lastPathComponent, "base64": b64Str, "cancelled": false])
                return
            }
        }
        respond(id: id, ok: true, result: ["cancelled": true])
    }

    func listBackups(id: Int) {
        let dir = backupsDirURL()
        var snaps: [[String: Any]] = []
        if let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey, .fileSizeKey]) {
            for f in files where f.pathExtension.lowercased() == "json" {
                let rv = try? f.resourceValues(forKeys: [.contentModificationDateKey, .fileSizeKey])
                snaps.append([
                    "name": f.lastPathComponent,
                    "date": (rv?.contentModificationDate ?? Date()).ISO8601Format(),
                    "bytes": rv?.fileSize ?? 0
                ])
            }
        }
        snaps.sort { (($0["date"] as? String) ?? "") > (($1["date"] as? String) ?? "") }
        // v1.42.2：补齐 cloudAvailable（网页备份提醒从 Electron 时代起就一直在读这个字段，
        // 换到原生壳后没跟着加，导致「有快照 + 开了 iCloud 就不提醒」这条判断从来没生效过）；
        // lastSnapshot 供「备份历史」显示上次留档时间 / 失败原因，不再静默。
        respond(id: id, ok: true, result: [
            "snapshots": snaps,
            "cloudAvailable": icloudAvailable(),
            "lastSnapshot": lastSnapshotStatus ?? NSNull()
        ])
    }

    func openBackupFolder(id: Int) {
        NSWorkspace.shared.open(backupsDirURL())
        respond(id: id, ok: true, result: "ok")
    }

    func icloudAvailable() -> Bool {
        let base = URL(fileURLWithPath: ICLOUD_BASE)
        return FileManager.default.fileExists(atPath: base.path)
    }

    // 原始文本（用于变更检测与快照）
    // v1.41.78：一天一个文件之后，"当前这份"= 目录里最新的那一份。
    // 仍然兼容老的固定名 bookkeeping-sync.json（它也是同前缀，自然进入候选）。
    func readICloudString() -> String? {
        for url in icloudSyncFiles() {
            if let str = try? String(contentsOf: url, encoding: .utf8), !str.isEmpty { return str }
        }
        return nil
    }

    // 返回已解析的对象——网页的 looksEncrypted(obj) 要求传对象而非字符串
    func readICloud() -> Any? {
        guard let str = readICloudString(),
              let data = str.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) else { return nil }
        return obj
    }

    // 同步文件夹里**全部**账本（已解析对象，按修改时间从旧到新）。
    // 网页的 mergeAllCloud() 会逐份合并；只挑"最新那一份"的老做法会被自己每次保存
    // 刷新的时间戳压住，手机导出的那份（以及 iOS 生成的"副本"）就永远合不进来。
    // 解析失败的文件直接跳过，不因为一个坏文件把整批同步拖垮。
    // v1.41.78：一天一个文件之后这里会越攒越多（每份都是全量），所以只取最近 30 份来合并。
    // 每份本身就是完整快照，30 份足够覆盖"另一台设备最近一个月写过的东西"，
    // 启动时也不会因为攒了两年而要读几百个文件。
    func readICloudAll() -> [Any] {
        let dir = icloudDirURL()
        guard let files = try? FileManager.default.contentsOfDirectory(
            at: dir, includingPropertiesForKeys: [.contentModificationDateKey]) else { return [] }
        let mtime: (URL) -> Date = { url in
            (try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
        }
        let newestFirst = files
            .filter { $0.pathExtension.lowercased() == "json" }
            .sorted { mtime($0) > mtime($1) }
            .prefix(30)
        let jsons = Array(newestFirst).reversed()          // 仍然从旧到新合并
        var out: [Any] = []
        for f in jsons {
            guard let str = try? String(contentsOf: f, encoding: .utf8),
                  let data = str.data(using: .utf8),
                  let obj = try? JSONSerialization.jsonObject(with: data) else { continue }
            out.append(obj)
        }
        return out
    }

    func writeICloud(args: [Any], id: Int) {
        // payload / envelope 由网页算好，envelope 优先（加密态）
        let payload = args.first
        let envelope = args.count > 1 ? args[1] : nil
        let chosen = (envelope is NSNull || envelope == nil) ? payload : envelope
        guard let obj = chosen else { respond(id: id, ok: false, result: "没有可写内容"); return }
        // 第三个参数是文件名（v1.42.2 起网页给的是固定名 bookkeeping-sync.json）。老版网页不给就退回固定名。
        var name = SYNC_FILENAME
        if args.count > 2, let n = args[2] as? String, isICloudSyncFileName(n) {
            name = n
        }
        do {
            let data: Data
            if let str = obj as? String {
                data = Data(str.utf8)
            } else {
                data = try JSONSerialization.data(withJSONObject: jsonSafeValue(obj), options: [.prettyPrinted, .fragmentsAllowed])
            }
            try FileManager.default.createDirectory(at: icloudDirURL(), withIntermediateDirectories: true)
            let dest = icloudDirURL().appendingPathComponent(name)
            try data.write(to: dest, options: [.atomic])
            lastIcloudContent = String(data: data, encoding: .utf8)
            respond(id: id, ok: true, result: "ok")
        } catch {
            respond(id: id, ok: false, result: error.localizedDescription)
        }
    }

    // MARK: iCloud 文件监听（来自 iPhone / 另一台 Mac 的改动）
    func startICloudWatcher() {
        let dir = icloudDirURL()
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let fd = dir.path.withCString { open($0, O_EVTONLY) }
        guard fd >= 0 else { return }
        lastIcloudContent = readICloudString()
        let src = DispatchSource.makeFileSystemObjectSource(fileDescriptor: fd, eventMask: .all, queue: .global())
        src.setEventHandler { [weak self] in self?.checkICloudChange() }
        src.setCancelHandler { close(fd) }
        src.resume()
        icloudSource = src
    }

    func checkICloudChange() {
        guard let str = readICloudString() else { return }
        if str != lastIcloudContent {
            lastIcloudContent = str
            // 传解析后的对象给网页（与 readData 一致，resolveCloudPayload 需要对象）
            guard let data = str.data(using: .utf8),
                  let obj = try? JSONSerialization.jsonObject(with: data) else { return }
            let literal = jsonLiteral(obj)
            DispatchQueue.main.async { [weak self] in
                self?.webView?.evaluateJavaScript("window.__icloudFileChanged(\(literal));", completionHandler: nil)
            }
        }
    }

    // MARK: 本地快照：内容有变化才留一份
    // v1.42.2：改由网页在每次保存（3 秒防抖）后把当前存档推过来，不再让原生自己去读 iCloud 目录。
    // 老写法 snapshot() 依赖 readICloudString()，目录读不到 / 按天命名一变都会静默 return 且毫无提示，
    // 11-25 之后就这么停了 21 天没人发现。现在写盘结果还会回报给「备份历史」。
    func primeSnapshotBaseline() {
        // 启动时把"最新一份已有快照"的内容当作基线：这样重启后若数据没变，不会立刻又写一份重复的
        let dir = backupsDirURL()
        guard let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey]) else { return }
        let jsons = files.filter { $0.pathExtension.lowercased() == "json" }
        guard let newest = jsons.max(by: { a, b in
            let da = (try? a.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? Date.distantPast
            let db = (try? b.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? Date.distantPast
            return da < db
        }) else { return }
        lastSnapshotContent = try? String(contentsOf: newest, encoding: .utf8)
    }

    // 真正落盘：返回是否新写了一份；内容没变属于正常跳过，不算失败。
    func writeSnapshotContent(_ content: String) -> Bool {
        guard content != lastSnapshotContent else { return false }
        guard let data = content.data(using: .utf8) else {
            lastSnapshotStatus = ["ok": false, "reason": "内容无法转码"]
            return false
        }
        // v1.41.49：文件名改成「日期打头 + 设备本地时间」。
        // 旧写法用 ISO8601DateFormatter（UTC），文件名里的 Z 时间比北京时间早 8 小时，
        // 且 "bookkeeping-" 前缀 + T/Z 让名字又长又看不出是哪天；Finder 按名称排序时
        // 新格式直接按时间先后排好。只影响新生成的快照，旧文件保持原名不动。
        let fmt = DateFormatter()
        fmt.locale = Locale(identifier: "en_US_POSIX")   // 固定公历，别被地区日历改了年份
        fmt.timeZone = .current                          // 跟 Mac 系统时间一致，不再用 UTC
        fmt.dateFormat = "yyyy-MM-dd_HH-mm-ss"           // 冒号在 Finder 里显示不友好，用短横线
        let name = "\(fmt.string(from: Date())).json"
        let dest = backupsDirURL().appendingPathComponent(name)
        do {
            try FileManager.default.createDirectory(at: backupsDirURL(), withIntermediateDirectories: true)
            try data.write(to: dest, options: [.atomic])
            lastSnapshotContent = content
            lastSnapshotStatus = ["ok": true, "at": Date().ISO8601Format()]
            return true
        } catch {
            lastSnapshotStatus = ["ok": false, "reason": error.localizedDescription]
            return false
        }
    }

    // 网页每次保存后推当前存档过来；内容与 iCloud 那份同源，可直接被「导入 / 合并」恢复
    func writeSnapshot(args: [Any], id: Int) {
        guard let content = args.first as? String, !content.isEmpty else {
            respond(id: id, ok: false, result: "没有可写内容")
            return
        }
        lastPushedContent = content
        let wrote = writeSnapshotContent(content)
        respond(id: id, ok: true, result: ["written": wrote])
    }

    // Timer 与退出前的兜底：只重试网页最后推来的那份，彻底不再碰 iCloud 目录
    func snapshot() {
        guard let content = lastPushedContent else { return }
        _ = writeSnapshotContent(content)
    }

    // 红色关闭按钮 = 隐藏窗口（后台留着），不直接退出；
    // 点 Dock 图标经 applicationShouldHandleReopen 把同一份还活着的窗口抬出来，
    // WKWebView 从未被真正关掉/回收，所以秒开、不卡。要彻底退出用「退出」(Cmd+Q)。
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        window.orderOut(nil)   // 只隐藏，窗口和 WKWebView 都还活着
        return false          // 返回 false 表示"不真正关闭"
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if window == nil || !window.isVisible {
            window.makeKeyAndOrderFront(nil)
        }
        return true
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return false
    }

    func applicationWillTerminate(_ notification: Notification) {
        // 退出前留一份最新快照，避免"刚改完就关"丢掉最近一份备份
        snapshot()
        icloudSource?.cancel()
        snapshotTimer?.invalidate()
    }
}

// MARK: - 主菜单
// 必须有一个「编辑」菜单并带 拷贝 / 粘贴 / 剪切 / 全选 / 撤销 / 重做 这些标准动作，
// 否则 WKWebView 里的文本框收不到 Cmd+C / Cmd+V（键盘快捷键是走菜单 responder 链的），
// 表现成"整个 App 都不能复制粘贴"。WKWebView 自身会在有选区 / 焦点时响应这些动作。
func buildMainMenu() {
    let main = NSMenu()
    let appMenu = NSMenu()
    let appItem = NSMenuItem(title: "记账本", action: nil, keyEquivalent: "")
    appItem.submenu = appMenu
    main.addItem(appItem)
    appMenu.addItem(withTitle: "退出记账本", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

    let editMenu = NSMenu(title: "编辑")
    let editItem = NSMenuItem(title: "编辑", action: nil, keyEquivalent: "")
    editItem.submenu = editMenu
    main.addItem(editItem)
    editMenu.addItem(withTitle: "撤销", action: Selector("undo:"), keyEquivalent: "z")
    editMenu.addItem(withTitle: "重做", action: Selector("redo:"), keyEquivalent: "Z")
    editMenu.addItem(.separator())
    editMenu.addItem(withTitle: "剪切", action: Selector("cut:"), keyEquivalent: "x")
    editMenu.addItem(withTitle: "拷贝", action: Selector("copy:"), keyEquivalent: "c")
    editMenu.addItem(withTitle: "粘贴", action: Selector("paste:"), keyEquivalent: "v")
    editMenu.addItem(withTitle: "全选", action: Selector("selectAll:"), keyEquivalent: "a")
    editMenu.addItem(.separator())
    editMenu.addItem(withTitle: "删除", action: Selector("delete:"), keyEquivalent: "\u{08}")

    NSApp.mainMenu = main
}

// MARK: - 入口
@main
struct BookkeepingApp {
    static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.regular)
        let delegate = AppDelegate()
        app.delegate = delegate
        buildMainMenu()   // 必须有「编辑」菜单，Cmd+C / Cmd+V 才能进 WKWebView
        app.activate(ignoringOtherApps: true)
        app.run()
    }
}
