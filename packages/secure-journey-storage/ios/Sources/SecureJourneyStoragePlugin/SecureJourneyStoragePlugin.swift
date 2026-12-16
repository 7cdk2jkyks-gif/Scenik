import UIKit
import Capacitor
import CryptoKit
import Security
import WebKit

@objc(SecureJourneyStoragePlugin)
public class SecureJourneyStoragePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SecureJourneyStoragePlugin"
    public let jsName = "SecureJourneyStorage"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "activeJourney", returnType: CAPPluginReturnPromise),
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
    private var lifecycleDelegate: JourneyLifecycleDelegate?

    public override func load() {
        DispatchQueue.main.async { [weak self] in
            guard let self, let webView = self.bridge?.webView,
                  let original = webView.navigationDelegate else { return }
            if let existing = original as? JourneyLifecycleDelegate {
                self.lifecycleDelegate = existing
                return
            }
            let delegate = JourneyLifecycleDelegate(original: original)
            self.lifecycleDelegate = delegate
            webView.navigationDelegate = delegate
        }
    }

    @objc func activeJourney(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let memory = ActiveJourneyMemory.shared
            do {
                let action = call.getString("action") ?? ""
                if action == "boot" {
                    call.resolve(["document": memory.boot()])
                    return
                }
                if action == "diagnostics" {
                    call.resolve(["events": memory.events])
                    return
                }
                guard let document = call.getInt("document") else { throw ActiveJourneyMemory.Failure.invalid }
                if action == "bind" {
                    let rawOwner = call.getString("owner")
                    let owner = self.validOwner(rawOwner)
                    guard rawOwner == nil || owner != nil else { throw ActiveJourneyMemory.Failure.invalid }
                    let generation = try memory.bind(document: document, owner: owner)
                    call.resolve(["generation": generation, "revision": memory.revision])
                    return
                }
                guard let owner = self.validOwner(call.getString("owner")),
                      let generation = call.getInt("generation") else { throw ActiveJourneyMemory.Failure.invalid }
                switch action {
                case "read":
                    let value = try memory.read(document: document, generation: generation, owner: owner)
                    call.resolve(["value": value as Any? ?? NSNull()])
                case "clear":
                    let next = try memory.remove(document: document, generation: generation, owner: owner)
                    call.resolve(["generation": next])
                case "write":
                    guard let value = call.getString("value"), let version = call.getInt("version"),
                          let revision = call.getInt("revision"), let event = call.getString("event") else {
                        throw ActiveJourneyMemory.Failure.invalid
                    }
                    try memory.write(document: document, generation: generation, owner: owner,
                                     version: version, revision: revision, value: value, event: event)
                    call.resolve(["revision": revision])
                default: throw ActiveJourneyMemory.Failure.invalid
                }
            } catch {
                call.reject("ACTIVE_JOURNEY_REJECTED")
            }
        }
    }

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
