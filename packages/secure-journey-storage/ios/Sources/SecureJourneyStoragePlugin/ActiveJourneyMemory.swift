import Foundation

// Process memory only. All callers use the main queue; no filesystem/keychain APIs.
final class ActiveJourneyMemory {
    static let shared = ActiveJourneyMemory()
    static let maximumBytes = 2_000_000
    static let lifetime: TimeInterval = 12 * 60 * 60
    private(set) var document = 0
    private(set) var generation = 0
    private var owner: String?
    private var value: String?
    private var deadline: TimeInterval = 0
    private(set) var revision = 0
    private(set) var events: [[String: Any]] = []
    private let clock: () -> TimeInterval

    init(clock: @escaping () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }) {
        self.clock = clock
    }

    func record(_ event: String) {
        // Only native call sites choose these constants. No bridge-supplied log fields.
        events.append(["event": event, "uptimeSeconds": Int(clock()),
                       "document": document, "checkpointPresent": value != nil])
        if events.count > 50 { events.removeFirst(events.count - 50) }
    }

    func boot() -> Int {
        expire()
        document += 1
        record("document_boot")
        return document
    }

    func bind(document: Int, owner: String?) throws -> Int {
        guard document == self.document else { throw Failure.stale }
        expire()
        if self.owner != owner {
            clear()
            self.owner = owner
        }
        return generation
    }

    func read(document: Int, generation: Int, owner: String) throws -> String? {
        try validate(document, generation, owner)
        return value
    }

    func write(document: Int, generation: Int, owner: String, version: Int,
               revision: Int, value: String, event: String) throws {
        try validate(document, generation, owner)
        guard version == 1, value.utf8.count <= Self.maximumBytes,
              revision > self.revision,
              ["start", "replacement", "reroute_attempt", "resume"].contains(event),
              (self.value != nil || event == "start") else { throw Failure.invalid }
        if self.value == nil {
            deadline = clock() + Self.lifetime
            let expectedGeneration = generation
            DispatchQueue.main.asyncAfter(deadline: .now() + Self.lifetime) { [weak self] in
                guard let self, self.generation == expectedGeneration else { return }
                self.expire()
            }
        }
        self.value = value
        self.revision = revision
        record(event)
    }

    func remove(document: Int, generation: Int, owner: String) throws -> Int {
        try validate(document, generation, owner)
        clear()
        return self.generation
    }

    func clearOwner() {
        clear()
        owner = nil
    }

    func expire() {
        if value != nil && clock() >= deadline { clear(event: "expired") }
    }

    private func validate(_ document: Int, _ generation: Int, _ owner: String) throws {
        expire()
        guard document == self.document, generation == self.generation,
              owner == self.owner else { throw Failure.stale }
    }

    private func clear(event: String = "cleared") {
        value = nil
        deadline = 0
        revision = 0
        generation += 1
        record(event)
    }

    enum Failure: Error { case stale, invalid }
}
