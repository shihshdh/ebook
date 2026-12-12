import UIKit
import Capacitor
import BackgroundTasks
import UserNotifications

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        ReleaseRefresh.shared.register()
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        ReleaseRefresh.shared.restore()
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        if url.isFileURL {
            EbookFiles.offer(url) { [weak self] error in
                guard let error = error, let view = self?.window?.rootViewController else { return }
                let alert = UIAlertController(title: "无法打开文件", message: error.localizedDescription, preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "好", style: .default))
                view.present(alert, animated: true)
            }
            return true
        }
        // Called when the app was launched with a url. Feel free to add additional processing here,
        // but if you want the App API to support tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        // Called when the app was launched with an activity, including Universal Links.
        // Feel free to add additional processing here, but if you want the App API to support
        // tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

}

// 使用 Capacitor 已注册的本地通知路由，避免替换系统代理或影响其他插件。
@objc(ReleaseAlerts)
public final class ReleaseAlerts: CAPPlugin, CAPBridgedPlugin, NotificationHandlerProtocol {
    public let identifier = "ReleaseAlerts"
    public let jsName = "ReleaseAlerts"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "enable", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disable", returnType: CAPPluginReturnPromise)
    ]

    public override func load() {
        if let router = bridge?.notificationRouter, router.localNotificationHandler == nil {
            router.localNotificationHandler = self
        }
    }

    @objc func getStatus(_ call: CAPPluginCall) {
        Task { @MainActor in
            let enabled = await ReleaseRefresh.shared.status()
            call.resolve(["enabled": enabled])
        }
    }

    @objc func enable(_ call: CAPPluginCall) {
        Task { @MainActor in
            let enabled = await ReleaseRefresh.shared.enable()
            call.resolve(["enabled": enabled])
        }
    }

    @objc func disable(_ call: CAPPluginCall) {
        Task { @MainActor in
            ReleaseRefresh.shared.disable()
            call.resolve(["enabled": false])
        }
    }

    public func willPresent(notification: UNNotification) -> UNNotificationPresentationOptions {
        return notification.request.identifier == ReleaseManifest.identifier ? [.banner, .list] : []
    }

    public func didReceive(response: UNNotificationResponse) {
        guard response.actionIdentifier == UNNotificationDefaultActionIdentifier,
              response.notification.request.identifier == ReleaseManifest.identifier else { return }
        DispatchQueue.main.async {
            self.notifyListeners("openUpdate", data: [:], retainUntilConsumed: true)
        }
    }
}

// 后台只读取仓库官方清单。禁止跟随重定向，不访问代理、书源或安装包。
private struct ReleaseManifest: Decodable {
    static let identifier = "app.librarium.reader.release-check"
    private struct Asset: Decodable {
        let file: String
        let sha256: String
        let unsigned: Bool
    }
    let version: String
    private let ios: Asset?
    private let draft: Bool?
    private let prerelease: Bool?

    func isNewer(than current: String) -> Bool {
        let format = #"\A(0|[1-9][0-9]{0,8})(\.(0|[1-9][0-9]{0,8})){2}\z"#
        guard draft != true, prerelease != true, let asset = ios, asset.unsigned,
              asset.file == "EBOOK_\(version)_ios-unsigned.ipa",
              asset.sha256.range(of: #"\A[0-9a-fA-F]{64}\z"#, options: .regularExpression) != nil,
              version.range(of: format, options: .regularExpression) != nil,
              current.range(of: format, options: .regularExpression) != nil else { return false }
        return version.compare(current, options: .numeric) == .orderedDescending
    }

    private final class NoRedirect: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }

    static func fetch() async throws -> ReleaseManifest {
        let source = URL(string: "https://raw.githubusercontent.com/shihshdh/ebook/main/latest.json")!
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 8
        config.timeoutIntervalForResource = 15
        config.httpShouldSetCookies = false
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }
        let (bytes, response) = try await session.bytes(from: source, delegate: NoRedirect())
        let limit = 256 * 1024
        guard let http = response as? HTTPURLResponse, http.url == source, http.statusCode == 200,
              http.expectedContentLength <= Int64(limit) else { throw URLError(.badServerResponse) }
        var data = Data()
        for try await byte in bytes {
            if data.count % 4096 == 0 { try Task.checkCancellation() }
            guard data.count < limit else { throw URLError(.dataLengthExceedsMaximum) }
            data.append(byte)
        }
        return try JSONDecoder().decode(ReleaseManifest.self, from: data)
    }
}

// iOS 自主决定唤醒时间。只在用户开启后提交刷新，任务完成、取消和超时在主线程互斥收尾。
@MainActor
private final class ReleaseRefresh {
    static let shared = ReleaseRefresh()
    private let defaults = UserDefaults.standard
    private let center = UNUserNotificationCenter.current()
    private let scheduler = BGTaskScheduler.shared
    private let id = ReleaseManifest.identifier
    private let enabledKey = "ebook.release-alerts.enabled"
    private let lastKey = "ebook.release-alerts.lastVersion"
    private var subscribed: Bool { defaults.bool(forKey: enabledKey) }
    private var available: Bool { registered && UIApplication.shared.backgroundRefreshStatus == .available }
    private var registered = false
    private var generation = 0
    private var active: BGAppRefreshTask?
    private var work: Task<Void, Never>?

    func register() {
        registered = scheduler.register(forTaskWithIdentifier: id, using: .main) { task in
            guard let refresh = task as? BGAppRefreshTask else {
                task.setTaskCompleted(success: false)
                return
            }
            Task { @MainActor in self.run(refresh) }
        }
    }

    func status() async -> Bool {
        guard subscribed, available else { return false }
        let settings = await center.notificationSettings()
        return subscribed && available && settings.authorizationStatus == .authorized
    }

    func restore() {
        guard subscribed, available else { return }
        // 已有请求时不重复推迟 earliestBeginDate。
        Task {
            let pending = await scheduler.pendingTaskRequests()
            if !pending.contains(where: { $0.identifier == id }), await status() { _ = schedule() }
        }
    }

    func enable() async -> Bool {
        guard available else { return false }
        generation += 1
        let token = generation
        let granted = try? await center.requestAuthorization(options: [.alert])
        guard token == generation, granted == true, schedule() else { return false }
        defaults.set(true, forKey: enabledKey)
        return true
    }

    func disable() {
        generation += 1
        defaults.set(false, forKey: enabledKey)
        scheduler.cancel(taskRequestWithIdentifier: id)
        if let task = active { finish(task, success: false) }
        removeNotice()
    }

    private func removeNotice() {
        center.removePendingNotificationRequests(withIdentifiers: [id])
        center.removeDeliveredNotifications(withIdentifiers: [id])
    }

    private func schedule() -> Bool {
        guard available else { return false }
        let request = BGAppRefreshTaskRequest(identifier: id)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 3600)
        do { try scheduler.submit(request); return true }
        catch { return false }
    }

    private func run(_ task: BGAppRefreshTask) {
        guard subscribed, active == nil else {
            task.setTaskCompleted(success: false)
            return
        }
        active = task
        task.expirationHandler = { [weak task] in
            guard let expired = task else { return }
            Task { @MainActor in self.finish(expired, success: false) }
        }
        work = Task {
            do {
                guard await status(), !Task.isCancelled else { finish(task, success: false); return }
                _ = schedule()
                let manifest = try await ReleaseManifest.fetch()
                try Task.checkCancellation()
                let current = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
                if manifest.isNewer(than: current), manifest.isNewer(than: defaults.string(forKey: lastKey) ?? "0.0.0"),
                   await status(), !Task.isCancelled {
                    let content = UNMutableNotificationContent()
                    content.title = "EBOOK \(manifest.version) 已发布"
                    content.body = "轻点查看更新内容及安装方式"
                    try await center.add(UNNotificationRequest(identifier: id, content: content, trigger: nil))
                    if !subscribed { removeNotice() }
                    else { defaults.set(manifest.version, forKey: lastKey) }
                }
                finish(task, success: true)
            } catch {
                finish(task, success: false)
            }
        }
    }

    private func finish(_ task: BGAppRefreshTask, success: Bool) {
        guard active === task else { return }
        active = nil
        task.expirationHandler = nil
        if !success { work?.cancel() }
        work = nil
        task.setTaskCompleted(success: success)
    }
}
