import { createFileRoute, Link } from "@tanstack/react-router";
import { AppContentShell } from "@/components/AppContentShell";

export const Route = createFileRoute("/help")({
  head: () => ({
    meta: [
      { title: "Help & Support — Scenik" },
      {
        name: "description",
        content: "Answers to common Scenik questions and ways to contact support.",
      },
    ],
  }),
  component: HelpPage,
});

export const SCENIK_SUPPORT_EMAIL = "support@goscenik.com";

export const FAQ_ITEMS = [
  {
    question: "What is Scenik?",
    answer:
      "Scenik creates scenic driving journeys around your preferences and available time, using mapping, routing, place, and road data.",
  },
  {
    question: "Why does Scenik ask how much extra time I have?",
    answer:
      "Your allowance tells Scenik how much longer than the fastest route it may explore. Scenik may use less when a longer option would not improve the journey enough.",
  },
  {
    question: "How does Scenik choose a journey?",
    answer:
      "Scenik evaluates available routes and verified discoveries against your moods, themes, required stops, and time allowance. Route suggestions remain subject to live road conditions and third-party map data.",
  },
  {
    question: "How does the 7-day trial work?",
    answer:
      "An introductory trial may be shown when the App Store confirms that your account is eligible. The purchase screen shows the verified duration, price, and renewal terms before you subscribe.",
  },
  {
    question: "What happens if I don't subscribe?",
    answer:
      "You can browse permitted Scenik surfaces, but a Scenik subscription is required to generate new live journeys.",
  },
  {
    question: "How do I cancel my Scenik subscription?",
    answer:
      "For an iOS purchase, manage Scenik in Apple Subscriptions. For a web purchase, use Manage subscription in Settings or Paddle. Deleting your Scenik account does not cancel store or Paddle billing.",
  },
  {
    question: "How do I restore a subscription?",
    answer:
      "Sign in to the Scenik account associated with the subscription, then choose Restore Purchases in Settings. Restoration verifies the purchase with the billing provider.",
  },
  {
    question: "What is Scenic Narration?",
    answer:
      "Scenic Narration uses your device's local speech capabilities to read selected verified discoveries during navigation. Turn instructions take priority, and narration can be changed or turned off in Settings.",
  },
  {
    question: "How do multi-stop journeys work?",
    answer:
      "Add required places in the planner. Scenik preserves their order while it evaluates the journey and may add route discoveries that fit your allowance.",
  },
  {
    question: "Can I use Scenik offline?",
    answer:
      "Offline support is limited. On a supported native device, the latest authorized journey may be restored and some guidance or local narration may remain available. Map tiles, new journey generation, Community, and some account checks require a connection.",
  },
  {
    question: "Why does Scenik need my location?",
    answer:
      "Typed locations can be used for planning. Scenik asks for current-location access when you use location or navigation features so it can show progress and guidance. You can deny or later change permission in device settings.",
  },
  {
    question: "How do I delete my account?",
    answer:
      "Open Settings and choose Delete account, or use the public deletion page if you cannot sign in. Account deletion is permanent and does not cancel an Apple or Paddle subscription.",
  },
  {
    question: "How do I contact support?",
    answer: `Email ${SCENIK_SUPPORT_EMAIL}. Please do not include passwords, payment details, or other secrets.`,
  },
] as const;

function HelpPage() {
  return (
    <AppContentShell>
      <main className="mx-auto max-w-3xl px-4 pb-16 pt-4 sm:px-6 sm:pt-8">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Support</p>
        <h1 className="mt-2 font-serif text-3xl font-semibold text-ink sm:text-4xl">
          Help &amp; Support
        </h1>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          Straightforward answers about journeys, subscriptions, privacy, and your account.
        </p>

        <section className="mt-8" aria-labelledby="faq-heading">
          <h2 id="faq-heading" className="font-serif text-2xl font-semibold text-ink">
            Frequently Asked Questions
          </h2>
          <div className="mt-4 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-paper">
            {FAQ_ITEMS.map((item) => (
              <details key={item.question} className="group px-5 py-4 sm:px-6">
                <summary className="cursor-pointer list-none pr-7 font-medium text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-4">
                  {item.question}
                  <span
                    aria-hidden="true"
                    className="float-right text-primary group-open:rotate-45"
                  >
                    +
                  </span>
                </summary>
                <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground">
                  {item.answer}
                </p>
              </details>
            ))}
          </div>
        </section>

        <section
          className="mt-8 rounded-2xl border border-border bg-card p-5 shadow-paper sm:p-6"
          aria-labelledby="contact-heading"
        >
          <h2 id="contact-heading" className="font-serif text-xl font-semibold text-ink">
            Contact Scenik
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Need more help? Email our support team.
          </p>
          <a
            className="mt-3 inline-block font-medium text-primary underline underline-offset-4"
            href={`mailto:${SCENIK_SUPPORT_EMAIL}`}
          >
            {SCENIK_SUPPORT_EMAIL}
          </a>
        </section>

        <nav
          aria-label="Legal and account links"
          className="mt-8 flex flex-wrap gap-x-5 gap-y-3 text-sm"
        >
          <Link to="/privacy" className="text-primary underline">
            Privacy Policy
          </Link>
          <Link to="/terms" className="text-primary underline">
            Terms
          </Link>
          <Link to="/refund" className="text-primary underline">
            Subscription &amp; Refund Terms
          </Link>
          <Link to="/delete-account" className="text-primary underline">
            Delete account
          </Link>
        </nav>
      </main>
    </AppContentShell>
  );
}
