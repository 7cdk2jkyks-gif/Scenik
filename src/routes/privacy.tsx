import { createFileRoute, Link } from "@tanstack/react-router";
import { AppContentShell } from "@/components/AppContentShell";

export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [
      { title: "Privacy Notice — Scenik" },
      {
        name: "description",
        content:
          "How Scenik collects, uses, shares, and protects your personal information, and the rights you have.",
      },
      { property: "og:title", content: "Privacy Notice — Scenik" },
      {
        property: "og:description",
        content:
          "How Scenik collects, uses, shares, and protects your personal information, and the rights you have.",
      },
    ],
  }),
  component: PrivacyPage,
});

function PrivacyPage() {
  return (
    <AppContentShell>
      <article className="prose prose-neutral mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-8">
        <h1 className="font-serif text-3xl font-semibold text-ink sm:text-4xl">Privacy Notice</h1>
        <p className="mt-2 text-sm text-muted-foreground">Last updated: 6 September 2026</p>

        <section className="mt-8 space-y-6 text-ink/85 leading-relaxed">
          <div>
            <h2 className="font-serif text-2xl font-semibold text-ink">
              1. Introduction and controller
            </h2>
            <p>
              This Privacy Notice explains how Scenik ("we", "us", "our"), the operator of the
              Scenik website at goscenik.com and the Scenik mobile apps on iOS and Android (the
              "Service"), collects, uses, discloses, and protects personal data about you. Scenik is
              the data controller for the personal data described in this notice. This notice
              reflects our obligations under the UK GDPR, the EU GDPR, the California Consumer
              Privacy Act (CCPA/CPRA), and similar privacy laws.
            </p>
            <p>If you do not agree with this notice, please do not use the Service.</p>
          </div>

          <div>
            <h2 className="font-serif text-2xl font-semibold text-ink">2. Summary at a glance</h2>
            <ul className="list-disc pl-5 space-y-1">
              <li>
                We collect account, route, device, and (during navigation only) location data to run
                the Service.
              </li>
              <li>
                We do <strong>not</strong> sell your personal data and do not use advertising
                cookies or targeted advertising.
              </li>
              <li>
                Precise GPS location is used when you request a current-location or
                active-navigation feature and is not stored as a location history.
              </li>
              <li>
                Payments are handled by Paddle (web), Apple (iOS), or Google (Android). We never see
                or store your full card number.
              </li>
              <li>
                You can update profile information and permanently delete your account from
                Settings. Contact us for other privacy requests.
              </li>
            </ul>
          </div>

          <div>
            <h2 className="font-serif text-2xl font-semibold text-ink">3. Data we collect</h2>

            <h3 className="font-serif text-xl font-semibold text-ink mt-4">
              3.1 Account information
            </h3>
            <p>
              When you create an account we process your email address, optional display name and
              bio, unit and language preferences, authentication-provider identifiers when you use
              Google or Apple sign-in, account and Terms-acceptance timestamps, and a
              device-generated identifier for guest sessions where offered. We use this data to
              identify you, secure your account, personalise your experience, and enforce our Terms.
            </p>

            <h3 className="font-serif text-xl font-semibold text-ink mt-4">3.2 Route data</h3>
            <p>
              When you plan or save routes we collect: origin and destination addresses (as text and
              as geocoded latitude/longitude), waypoints, mood and theme selections, generated route
              data (polylines, distance, duration, scenic score), route titles you set, the
              visibility state (private or public), saved-route metadata, comments and ratings you
              leave on other users' public routes, likes, and road reports you submit. If you make a
              route public, the route title, polyline, origin/destination area, and comments become
              visible to other users of the Service.
            </p>
            <p className="mt-2">
              Your included introductory journey is stored privately, including its route and
              places, so you can reopen and navigate it on another device. We retain account-bound
              redemption state to prevent repeat use. Verified mailbox information may be used to
              recognise an already-redeemed allowance; we do not use device fingerprinting for this.
            </p>
            <p>
              For journeys that generate successfully, we keep owner-only lifecycle metadata such as
              whether navigation started, reached its verified arrival state, or was explicitly
              saved; the selected mood and theme; requested and planned time; planned distance; and
              the number of discoveries presented. Completed journey mileage means the planned route
              distance for journeys whose verified arrival state fired. It is not an odometer or GPS
              measurement. We do not add continuous positions, road-by-road traces, or route
              polylines to this history. A future destination-free journey may retain its provider
              place identifier solely to avoid repeatedly suggesting the same destination.
            </p>
            <p className="mt-2">
              We may also keep owner-only app education state, such as the tour version you
              completed or skipped and which contextual tips you dismissed, so those prompts do not
              repeatedly appear across your devices.
            </p>

            <h3 className="font-serif text-xl font-semibold text-ink mt-4">
              3.3 Current location and navigation
            </h3>
            <p>
              We request your device's precise GPS position when you choose a current-location
              feature or use turn-by-turn navigation in the foreground. During navigation it is
              processed transiently, in-session, to show route progress, estimate speed and ETA, and
              trigger guidance. Precise location fixes are{" "}
              <strong>not written to our database</strong> and are{" "}
              <strong>not built into a location history</strong> that we can browse or share. You
              can plan with typed locations instead. Location access requires an OS permission that
              you can deny or later change in device settings; current-location and navigation
              features will be limited without it.
            </p>

            <h3 className="font-serif text-xl font-semibold text-ink mt-4">
              3.4 Payment processing
            </h3>
            <p>
              We store subscription state (plan identifier, status, current period end, cancellation
              flag, environment such as test/live), the payment processor's customer and
              subscription identifiers, and the timestamp of purchase events. We do{" "}
              <strong>not</strong> collect or store full card numbers, CVCs, or any payment
              instrument details. Card processing is performed entirely by Paddle (on the web),
              Apple (in the iOS app), or Google (in the Android app). See section 6 for their roles.
            </p>

            <h3 className="font-serif text-xl font-semibold text-ink mt-4">
              3.5 Product analytics (opt-in)
            </h3>
            <p>
              If analytics is configured and you consent, PostHog may receive privacy-filtered
              product events such as page categories and feature outcomes, plus coarse app or
              browser context. We disable autocapture and session replay, respect Do Not Track, and
              do not send journey addresses, coordinates, route geometry, profile answers, or
              free-text content. You can withdraw consent on this device at any time. We do not use
              analytics for advertising or profiling.
            </p>

            <h3 className="font-serif text-xl font-semibold text-ink mt-4">
              3.6 Technical and diagnostic data
            </h3>
            <p>
              Our service infrastructure processes request metadata such as IP address and
              user-agent for delivery, security, rate limiting, and abuse prevention. We also create
              privacy-preserving security signals to enforce service limits. Scenik does not
              currently operate a separate crash-reporting SDK.
            </p>

            <h3 className="font-serif text-xl font-semibold text-ink mt-4">
              3.7 Support communications
            </h3>
            <p>
              If you contact us for support, we process the content of your messages, your contact
              details, and any information you choose to share, in order to respond and keep a
              record of the issue.
            </p>

            <h3 className="font-serif text-xl font-semibold text-ink mt-4">
              3.8 Data we do not collect
            </h3>
            <p>
              We do not collect biometric data, health data, contact lists, calendar entries,
              microphone audio, or advertising identifiers. Journey Memories processes only the
              photographs you explicitly select or capture, as described below.
            </p>
          </div>

          <div>
            <h2 className="font-serif text-2xl font-semibold text-ink">
              4. How we use your data (purposes)
            </h2>
            <ul className="list-disc pl-5 space-y-1">
              <li>
                <strong>Provide the Service:</strong> create and manage your account, authenticate
                you, generate scenic routes, provide navigation and voice guidance, save your
                routes, and enable community features.
              </li>
              <li>
                <strong>Personalise:</strong> remember your preferences (units, language, saved
                locations, consent choices).
              </li>
              <li>
                <strong>Payments and subscriptions:</strong> confirm entitlements, apply the correct
                plan, and reconcile with the payment processor.
              </li>
              <li>
                <strong>Communicate:</strong> respond to support, send essential transactional
                notices (e.g. account changes, billing, security alerts).
              </li>
              <li>
                <strong>Improve:</strong> understand feature usage in aggregate, diagnose errors,
                and prioritise improvements.
              </li>
              <li>
                <strong>Security and fraud prevention:</strong> detect abuse, rate-limit requests,
                prevent unauthorised access, and investigate suspicious activity.
              </li>
              <li>
                <strong>Comply with law:</strong> respond to lawful requests, meet tax, accounting,
                and record-keeping obligations, and enforce our Terms.
              </li>
            </ul>
          </div>

          <div>
            <h2 className="font-serif text-2xl font-semibold text-ink">
              5. Legal bases (UK/EU GDPR)
            </h2>
            <ul className="list-disc pl-5 space-y-1">
              <li>
                <strong>Performance of a contract:</strong> account creation, delivering routes,
                navigation, payments, and support.
              </li>
              <li>
                <strong>Legitimate interests:</strong> security, fraud prevention, service
                reliability, service improvement, and defending legal claims — balanced against your
                rights and freedoms.
              </li>
              <li>
                <strong>Consent:</strong> optional product analytics and any non-essential cookies.
                You may withdraw consent at any time without affecting past processing.
              </li>
              <li>
                <strong>Legal obligation:</strong> tax records, responding to lawful requests, and
                meeting statutory retention duties.
              </li>
            </ul>
          </div>

          <div>
            <h2 className="font-serif text-2xl font-semibold text-ink">
              6. Sharing and processors
            </h2>
            <p>
              We share personal data only with providers that help us run the Service, under written
              contracts that require appropriate security and confidentiality. We do not sell your
              personal data and do not share it for cross-context behavioural advertising.
            </p>
            <ul className="list-disc pl-5 space-y-1">
              <li>
                <strong>Hosting, database, authentication, and storage:</strong> our managed cloud
                infrastructure provider (acting as processor).
              </li>
              <li>
                <strong>Maps, directions, geocoding, places autocomplete:</strong> Google Maps
                Platform.
              </li>
              <li>
                <strong>Road and geographic data:</strong> OpenStreetMap's Overpass service may be
                used to obtain road-related data needed by route features.
              </li>
              <li>
                <strong>Payments (web):</strong> Paddle, acting as Merchant of Record for web
                subscriptions.
              </li>
              <li>
                <strong>Payments (iOS):</strong> Apple, via App Store and StoreKit.
              </li>
              <li>
                <strong>Payments (Android):</strong> Google, via Google Play Billing.
              </li>
              <li>
                <strong>Subscription management (mobile):</strong> RevenueCat, which receives store
                receipts to determine your entitlement.
              </li>
              <li>
                <strong>Product analytics (opt-in):</strong> PostHog.
              </li>
              <li>
                <strong>Authorities and legal:</strong> we may disclose data where required by law,
                to comply with legal process, to enforce our Terms, or to protect rights, property,
                or safety.
              </li>
              <li>
                <strong>Corporate transactions:</strong> in a merger, acquisition, or asset sale,
                personal data may be transferred subject to this notice or an equivalent one.
              </li>
            </ul>
          </div>

          <div>
            <h2 className="font-serif text-2xl font-semibold text-ink">
              7. International transfers
            </h2>
            <p>
              Some processors are located outside the UK/EEA (including the United States). Where
              personal data is transferred outside your jurisdiction, we rely on lawful transfer
              mechanisms such as the UK International Data Transfer Agreement, the EU Standard
              Contractual Clauses, and applicable adequacy decisions. You may request more
              information about our transfer safeguards using the contact details below.
            </p>
          </div>

          <div>
            <h2 className="font-serif text-2xl font-semibold text-ink">8. Retention</h2>
            <p>We keep personal data only as long as necessary for the purposes described:</p>
            <ul className="list-disc pl-5 space-y-1">
              <li>
                <strong>Account and profile:</strong> for as long as your account is active.
              </li>
              <li>
                <strong>Routes, ratings, comments:</strong> until you delete them or your account.
              </li>
              <li>
                <strong>Location fixes during navigation:</strong> processed transiently in-session
                and not stored.
              </li>
              <li>
                <strong>Support messages:</strong> up to 24 months after your query is resolved.
              </li>
              <li>
                <strong>Payment and tax records:</strong> retained by us and/or Paddle/Apple/Google
                for the period required by applicable tax and accounting law (typically 6–10 years).
              </li>
              <li>
                <strong>Security and abuse logs:</strong> up to 12 months.
              </li>
              <li>
                <strong>Analytics events (if you consented):</strong> up to 24 months, then
                aggregated or deleted.
              </li>
            </ul>
            <p>
              When you delete your account, we delete or irreversibly anonymise your personal data
              within 30 days, except where retention is required by law (for example, tax records)
              or where content has already been shared publicly (for example, comments on other
              users' public routes, which may be retained in an anonymised form).
            </p>
          </div>

          <section id="journey-memories" className="space-y-3">
            <h2 className="font-serif text-2xl font-semibold text-ink">
              Journey Memories — optional local photographs
            </h2>
            <p>
              When you enable Journey Memories, we store your account-bound feature choice, notice
              version and most recent change time to apply your preference. This optional product
              choice is separate from analytics consent and OS camera or photo permissions. You can
              disable it in Settings; declining does not prevent navigation.
            </p>
            <p>
              Only photos you manually select or capture are processed. The app re-encodes them on
              your device without their original metadata. It does not scan your library or
              automatically upload photos, postcards or image content to our servers or Community.
              Your selected photo and generated postcard are saved in this app/browser on this
              device only when you choose Save Postcard, with selected journey details and a
              creation timestamp. Browser and device storage protections apply; this is not an
              encrypted photo vault or backup service.
            </p>
            <p>
              Copies do not sync between devices. Device backups may include local app data, and
              browser clearing or uninstalling may remove it. You can delete individual copies or
              all copies in Settings. Disabling the feature does not delete them. In-app account
              deletion first clears copies in the current app/browser; copies on other devices or
              browser profiles must be removed there or by clearing that app’s storage. Account
              deletion removes the server preference. Original photos, Photos/Files exports, backups
              and copies shared through other services are outside these deletion controls.
            </p>
            <p>
              Sharing is a separate action you choose. Recipient apps may store or redistribute
              content under their own policies. Preview the photograph for faces, addresses and
              other identifying details. Route geometry, precise addresses, stops and Google imagery
              are not added to postcards. Optional details are limited to an available Scenik score,
              selected mood/theme and measured time in navigation; unavailable details are omitted.
            </p>
            <p>
              No automatic stop-triggered prompts are used. Camera access is requested only through
              your chosen capture action; selected-photo access uses the system/browser picker.
              Refusal leaves navigation available. We process the feature preference and requested
              local editing to provide the optional service; enabling it is not blanket
              data-protection consent. Contact us using the details in this notice to exercise your
              rights.
            </p>
          </section>

          <div>
            <h2 className="font-serif text-2xl font-semibold text-ink">9. Your rights</h2>
            <p>Subject to applicable law, you have the right to:</p>
            <ul className="list-disc pl-5 space-y-1">
              <li>request access to the personal data we hold about you;</li>
              <li>request correction of inaccurate or incomplete data;</li>
              <li>request deletion of your data ("right to be forgotten");</li>
              <li>request restriction or object to certain processing;</li>
              <li>request portability of the data you have provided to us;</li>
              <li>withdraw consent at any time, without affecting past processing;</li>
              <li>
                lodge a complaint with your local data protection authority — in the UK, the
                Information Commissioner's Office (ico.org.uk); in the EU/EEA, your national
                supervisory authority.
              </li>
            </ul>
            <p>
              You can update profile information and delete your account in Settings. For access,
              portability, or other privacy requests, contact us using the details below.
            </p>
          </div>

          <div>
            <h2 className="font-serif text-2xl font-semibold text-ink">
              10. California residents (CCPA/CPRA)
            </h2>
            <p>
              If you are a California resident, you have the right to know what personal information
              we collect, to request deletion or correction, to opt out of any "sale" or "sharing"
              (we do neither), and to be free from discrimination for exercising these rights. We
              disclose the categories of personal information we collect and our purposes in
              sections 3 and 4. To exercise your rights, use Settings or contact us.
            </p>
          </div>

          <div>
            <h2 className="font-serif text-2xl font-semibold text-ink">
              11. Cookies and local storage
            </h2>
            <p>
              Scenik uses necessary browser or device storage for authentication and session state,
              onboarding progress, preferences, consent choices, achievements, and
              location-permission acknowledgement. On supported native devices, an account-bound
              protected cache can restore the latest journey. If consented analytics is configured,
              PostHog may store a first-party identifier to deduplicate events. We do not use
              advertising, targeting, or cross-site tracking cookies.
            </p>
          </div>

          <div>
            <h2 className="font-serif text-2xl font-semibold text-ink">12. Children</h2>
            <p>
              Scenik is not directed at children under 16 and we do not knowingly collect their
              personal data. If you believe a child under 16 has provided us data, please contact us
              and we will delete it.
            </p>
          </div>

          <div>
            <h2 className="font-serif text-2xl font-semibold text-ink">13. Security</h2>
            <p>
              We use industry-standard measures to protect your data, including encryption in
              transit (HTTPS/TLS), encryption at rest for databases, least-privilege database access
              via row-level security policies, email verification (handled by our authentication
              provider), audit logging, and access controls on our infrastructure. No system is
              perfectly secure; please secure your email account, enable OS-level device protection,
              and notify us immediately if you suspect unauthorised access to your account.
            </p>
          </div>

          <div>
            <h2 className="font-serif text-2xl font-semibold text-ink">14. Route evaluation</h2>
            <p>
              Scenik creates and evaluates route suggestions using mapping, routing, place, and road
              data together with your selected preferences and time allowance. Scenic Narration uses
              local speech capabilities on your device. These suggestions are informational; always
              follow road signs, conditions, and applicable law.
            </p>
          </div>

          <div>
            <h2 className="font-serif text-2xl font-semibold text-ink">15. Third-party links</h2>
            <p>
              The Service may link to third-party websites (for example, Paddle's checkout, map data
              attributions, or provider policies). Those sites have their own privacy notices; we
              are not responsible for their practices.
            </p>
          </div>

          <div>
            <h2 className="font-serif text-2xl font-semibold text-ink">
              16. Changes to this notice
            </h2>
            <p>
              We may update this notice from time to time. Material changes will be highlighted
              in-app and the "Last updated" date above will change. Continued use after the
              effective date constitutes acknowledgement of the updated notice.
            </p>
          </div>

          <div>
            <h2 className="font-serif text-2xl font-semibold text-ink">17. Contact</h2>
            <p>
              Questions about this notice, or requests concerning your privacy rights, may be sent
              to{" "}
              <a href="mailto:support@goscenik.com" className="text-primary underline">
                support@goscenik.com
              </a>
              . Please include enough information for us to verify your identity and locate your
              account.
            </p>
          </div>
        </section>

        <div className="mt-10 flex flex-wrap gap-4">
          <Link to="/terms" className="text-primary underline">
            Terms & Conditions
          </Link>
          <Link to="/refund" className="text-primary underline">
            Subscription & Refund Terms
          </Link>
          <Link to="/delete-account" className="text-primary underline">
            Delete my account
          </Link>
          <Link to="/auth" className="text-primary underline">
            Back to sign in
          </Link>
        </div>
      </article>
    </AppContentShell>
  );
}
