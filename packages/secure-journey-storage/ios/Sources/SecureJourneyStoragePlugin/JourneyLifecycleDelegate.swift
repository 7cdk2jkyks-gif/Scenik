import WebKit

// Forward every optional delegate method to Capacitor. Termination is observed,
// then forwarded unchanged so Capacitor still resets its bridge and reloads.
final class JourneyLifecycleDelegate: NSObject, WKNavigationDelegate {
    private let original: WKNavigationDelegate
    init(original: WKNavigationDelegate) { self.original = original }

    override func responds(to selector: Selector!) -> Bool {
        super.responds(to: selector) || original.responds(to: selector)
    }

    override func forwardingTarget(for selector: Selector!) -> Any? {
        original.responds(to: selector) ? original : super.forwardingTarget(for: selector)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        ActiveJourneyMemory.shared.record("webcontent_terminated")
        original.webViewWebContentProcessDidTerminate?(webView)
    }
}
