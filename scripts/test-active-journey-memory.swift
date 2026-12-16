import Foundation

@main struct ActiveJourneyMemoryTests {
    static func main() throws {
        func check(_ value: Bool) { assert(value) }
        var now: TimeInterval = 10
        let store = ActiveJourneyMemory(clock: { now })
        let owner = "fixture-owner"
        let document = store.boot()
        let generation = try store.bind(document: document, owner: owner)
        func rejects(_ operation: () throws -> Void) {
            do { try operation(); fatalError("Expected rejection") } catch {}
        }
        func write(_ revision: Int = 1, _ event: String = "start", _ value: String = "{}", _ version: Int = 1) throws {
            try store.write(document: document, generation: generation, owner: owner,
                            version: version, revision: revision, value: value, event: event)
        }
        try write()
        check(try store.read(document: document, generation: generation, owner: owner) == "{}")
        rejects { try write() } // duplicate revision
        rejects { try write(2, "replacement", "{}", 2) }
        rejects { try write(2, "replacement", String(repeating: "x", count: 2_000_001)) }
        rejects { _ = try store.read(document: document, generation: generation, owner: "other") }
        try write(2, "reroute_attempt")
        try write(3, "replacement")
        let reloaded = store.boot()
        rejects { try write(4) } // old document cannot publish or reactivate an owner
        rejects { _ = try store.bind(document: document, owner: "other") }
        let lease = try store.bind(document: reloaded, owner: owner)
        check(try store.read(document: reloaded, generation: lease, owner: owner) == "{}")
        let cleared = try store.remove(document: reloaded, generation: lease, owner: owner)
        rejects { try store.write(document: reloaded, generation: lease, owner: owner, version: 1, revision: 4, value: "{}", event: "start") }
        rejects { try store.write(document: reloaded, generation: cleared, owner: owner, version: 1, revision: 1, value: "{}", event: "resume") }
        try store.write(document: reloaded, generation: cleared, owner: owner, version: 1, revision: 1, value: "{}", event: "start")
        now += ActiveJourneyMemory.lifetime
        rejects { _ = try store.read(document: reloaded, generation: cleared, owner: owner) }
        let fresh = try store.bind(document: reloaded, owner: owner)
        check(try store.read(document: reloaded, generation: fresh, owner: owner) == nil)
        try store.write(document: reloaded, generation: fresh, owner: owner, version: 1, revision: 1, value: "{}", event: "start")
        let switched = try store.bind(document: reloaded, owner: "other")
        check(try store.read(document: reloaded, generation: switched, owner: "other") == nil)
        store.clearOwner()
        rejects { _ = try store.read(document: reloaded, generation: switched, owner: "other") }
        for _ in 0..<60 { store.record("webcontent_terminated") }
        assert(store.events.count == 50)
        for event in store.events {
            assert(Set(event.keys) == Set(["event", "uptimeSeconds", "document", "checkpointPresent"]))
        }
        let newProcess = ActiveJourneyMemory()
        let d = newProcess.boot()
        let g = try newProcess.bind(document: d, owner: owner)
        check(try newProcess.read(document: d, generation: g, owner: owner) == nil)
        print("PASS: native memory read/reload, revision, version, size, owner, document fence, clear, expiry, process loss and sanitized ring assertions")
    }
}
