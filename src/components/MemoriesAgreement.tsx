export function MemoriesAgreement({ sectioned = false }: { sectioned?: boolean }) {
  return (
    <div className="space-y-3 text-sm">
      {sectioned && <h3 className="font-semibold">Safety first</h3>}
      <p>
        <strong>Your choice, your safety.</strong> Use Journey Memories only when safely and legally
        parked, never while driving or stopped in traffic. Scenik cannot verify safe parking. Places
        are not instructions to stop, park, leave your vehicle or take photographs.
      </p>
      {sectioned && <h3 className="font-semibold">Your photographs</h3>}
      <p>
        Choose only photographs you have the right to use. Respect privacy, children, property and
        access restrictions. Review visible faces, addresses and other identifying details before
        sharing.
      </p>
      {sectioned && <h3 className="font-semibold">Local storage and privacy</h3>}
      <p>
        Selected photos are processed on this device and re-encoded without original metadata.
        Scenik stores local app copies only when you choose Save Postcard. Nothing is automatically
        uploaded or published to Community. Device/browser storage may be cleared or included in
        device backups; this is not a backup service.
      </p>
      {sectioned && <h3 className="font-semibold">Sharing and deletion</h3>}
      <p>
        Switch off in Settings to stop using Memories; this does not delete saved copies. Delete
        individual copies or all copies separately. Deleting Scenik copies does not delete your
        originals, Photos/Files exports or copies held by other apps. Shared content is subject to
        the recipient service’s terms.
      </p>
      {sectioned && <h3 className="font-semibold">Your choice</h3>}
      <p>
        Enable is an optional product preference and safety acknowledgment, not agreement to
        analytics or a blanket legal consent. Photo/camera access is requested only when you choose
        those actions. Not now does not prevent navigation.
      </p>
      <p>
        <a href="/privacy#journey-memories" className="underline">
          Journey Memories Privacy Information
        </a>{" "}
        ·{" "}
        <a href="/terms" className="underline">
          Terms &amp; Conditions
        </a>
      </p>
    </div>
  );
}
