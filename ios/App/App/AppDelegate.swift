import UIKit
import Capacitor
import CryptoKit
import Security

@objc(SecureJourneyStoragePlugin)
public class SecureJourneyStoragePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SecureJourneyStoragePlugin"
    public let jsName = "SecureJourneyStorage"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setActiveOwner", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearActiveOwner", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "set", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "get", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
    ]

    private let service = "com.GoScenik.secure-journey-storage"
    private let keyAccount = "installation-key-v1"
    private let installMarker = "scenik.secure-journey.install-v1"
    private let maximumPlaintextBytes = 5_000_000
    private let maximumEncryptedFileBytes = 5_000_128
    private let allowedSlots = Set(["last-plan", "saved-routes"])
    private var activeOwner: String?

    // TEMPORARY FOR NATIVE STORAGE VALIDATION — compiled only for Xcode Debug.
    private func debugEvent(_ event: String) {
        #if DEBUG
        debugPrint("[TEMP_NATIVE_STORAGE] \(event)")
        #endif
    }

    @objc func setActiveOwner(_ call: CAPPluginCall) {
        guard let owner = validOwner(call.getString("owner")) else {
            call.reject("SECURE_CACHE_INVALID_INPUT")
            return
        }
        if let previous = activeOwner, previous != owner {
            clearFiles(previous)
        }
        activeOwner = nil
        do {
            try ensureDirectory(owner)
            activeOwner = owner
            debugEvent("owner_activation_succeeded")
            call.resolve()
        } catch {
            call.reject("SECURE_CACHE_OWNER_FAILED")
        }
    }

    @objc func clearActiveOwner(_ call: CAPPluginCall) {
        if let owner = activeOwner {
            clearFiles(owner)
        }
        activeOwner = nil
        call.resolve()
    }

    @objc func set(_ call: CAPPluginCall) {
        guard let owner = activeOwner,
              let slot = validSlot(call.getString("slot")),
              let value = call.getString("value"),
              let plaintext = value.data(using: .utf8),
              plaintext.count <= maximumPlaintextBytes else {
            call.reject("SECURE_CACHE_INVALID_INPUT")
            return
        }
        let url = fileURL(owner, slot)
        do {
            let sealed = try AES.GCM.seal(
                plaintext,
                using: installationKey(),
                authenticating: aad(owner, slot)
            )
            guard let combined = sealed.combined else { throw StorageError.encryption }
            try combined.write(to: url, options: [.atomic, .completeFileProtection])
            try excludeFromBackup(url)
            debugEvent("cache_file_present")
            let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
            if let size = attributes[.size] as? NSNumber,
               size.int64Value > 0,
               size.int64Value <= Int64(maximumEncryptedFileBytes) {
                debugEvent("cache_file_size_valid")
            } else {
                debugEvent("cache_file_size_invalid")
            }
            call.resolve()
        } catch StorageError.keychain {
            debugEvent("keychain_unavailable")
            try? FileManager.default.removeItem(at: url)
            call.reject("SECURE_CACHE_WRITE_FAILED")
        } catch {
            try? FileManager.default.removeItem(at: url)
            call.reject("SECURE_CACHE_WRITE_FAILED")
        }
    }

    @objc func get(_ call: CAPPluginCall) {
        guard let owner = activeOwner,
              let slot = validSlot(call.getString("slot")) else {
            call.reject("SECURE_CACHE_INVALID_INPUT")
            return
        }
        let url = fileURL(owner, slot)
        guard FileManager.default.fileExists(atPath: url.path) else {
            debugEvent("cache_file_absent")
            call.resolve(["value": NSNull()])
            return
        }
        debugEvent("cache_file_present")
        do {
            let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
            guard let fileSize = attributes[.size] as? NSNumber,
                  fileSize.int64Value > 0,
                  fileSize.int64Value <= Int64(maximumEncryptedFileBytes) else {
                try? FileManager.default.removeItem(at: url)
                call.reject("SECURE_CACHE_CORRUPT")
                return
            }
            let encrypted = try Data(contentsOf: url)
            debugEvent("cache_file_size_valid")
            guard encrypted.count <= maximumEncryptedFileBytes else {
                throw StorageError.corrupt
            }
            let box = try AES.GCM.SealedBox(combined: encrypted)
            let plaintext = try AES.GCM.open(
                box,
                using: installationKey(),
                authenticating: aad(owner, slot)
            )
            guard plaintext.count <= maximumPlaintextBytes else {
                throw StorageError.corrupt
            }
            guard let value = String(data: plaintext, encoding: .utf8) else {
                throw StorageError.corrupt
            }
            call.resolve(["value": value])
        } catch StorageError.keychain {
            debugEvent("keychain_unavailable")
            call.reject("SECURE_CACHE_CORRUPT")
        } catch {
            try? FileManager.default.removeItem(at: url)
            call.reject("SECURE_CACHE_CORRUPT")
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        guard let owner = activeOwner,
              let slot = validSlot(call.getString("slot")) else {
            call.reject("SECURE_CACHE_INVALID_INPUT")
            return
        }
        try? FileManager.default.removeItem(at: fileURL(owner, slot))
        call.resolve()
    }

    private func clearFiles(_ owner: String) {
        for slot in allowedSlots {
            try? FileManager.default.removeItem(at: fileURL(owner, slot))
        }
    }

    private func validOwner(_ value: String?) -> String? {
        guard let value, UUID(uuidString: value) != nil else { return nil }
        return value.lowercased()
    }

    private func validSlot(_ value: String?) -> String? {
        guard let value, allowedSlots.contains(value) else { return nil }
        return value
    }

    private func aad(_ owner: String, _ slot: String) -> Data {
        Data("scenik-secure-journey-v1|\(owner)|\(slot)".utf8)
    }

    private func fileURL(_ owner: String, _ slot: String) -> URL {
        let digest = SHA256.hash(data: Data("\(owner)|\(slot)".utf8))
        let token = digest.map { String(format: "%02x", $0) }.joined()
        return storageDirectory().appendingPathComponent(token).appendingPathExtension("cache")
    }

    private func storageDirectory() -> URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("ScenikSecureJourney", isDirectory: true)
    }

    private func ensureDirectory(_ owner: String) throws {
        let directory = storageDirectory()
        try FileManager.default.createDirectory(
            at: directory,
            withIntermediateDirectories: true,
            attributes: [.protectionKey: FileProtectionType.complete]
        )
        try excludeFromBackup(directory)
        for slot in allowedSlots {
            let existing = fileURL(owner, slot)
            if FileManager.default.fileExists(atPath: existing.path) {
                try excludeFromBackup(existing)
            }
        }
    }

    private func excludeFromBackup(_ url: URL) throws {
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var mutableURL = url
        try mutableURL.setResourceValues(values)
    }

    private func installationKey() throws -> SymmetricKey {
        let keyIdentity: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: keyAccount,
        ]
        if !UserDefaults.standard.bool(forKey: installMarker) {
            SecItemDelete(keyIdentity as CFDictionary)
            UserDefaults.standard.set(true, forKey: installMarker)
        }
        var query = keyIdentity
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecSuccess, let data = item as? Data, data.count == 32 {
            return SymmetricKey(data: data)
        }
        guard status == errSecItemNotFound else { throw StorageError.keychain }
        var bytes = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else {
            throw StorageError.keychain
        }
        let data = Data(bytes)
        let add: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: keyAccount,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
            kSecValueData as String: data,
        ]
        let addStatus = SecItemAdd(add as CFDictionary, nil)
        if addStatus == errSecDuplicateItem {
            return try installationKey()
        }
        guard addStatus == errSecSuccess else {
            throw StorageError.keychain
        }
        return SymmetricKey(data: data)
    }

    private enum StorageError: Error {
        case keychain
        case encryption
        case corrupt
    }
}

class ScenikBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(SecureJourneyStoragePlugin())
    }
}

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Override point for customization after application launch.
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
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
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
