import type { OnboardingPreferences } from "@/lib/onboarding-domain";
import { OnboardingSelectionSummary } from "./OnboardingSelectionSummary";
import type { IllustrativeJourney } from "@/lib/illustrative-journey";

export const SCENIK_DRAWING_PATH =
  "M34 171 C65 171 66 77 119 77 S165 124 203 124 S275 119 288 146 S308 171 326 171";

/** A diagram of an idea, deliberately not a map or a claim of verified places. */
export function ScenicIllustration({
  journey,
  animate = false,
}: {
  journey: IllustrativeJourney;
  animate?: boolean;
}) {
  return (
    <figure
      className={`scenik-illustration landscape-${journey.context} ${animate ? "scenik-illustration-animated" : ""}`}
    >
      <svg
        viewBox="0 0 360 228"
        role="img"
        aria-label={`Illustration: fastest route goes directly from A, Start, to C, Destination. The orange Scenik route goes via B, ${journey.detourPlace.toLowerCase()}.`}
      >
        <path className="landscape-fill" d="M0 133 Q75 65 160 139 T360 100 V228 H0Z" />
        <path
          className="landscape-contour"
          d="M0 155 Q65 90 148 161 T360 127 M0 169 Q66 105 148 177 T360 141"
        />
        {journey.context === "woodland" ? (
          <g className="landscape-symbol">
            <path d="M205 102 l15 -31 15 31Z M240 102 l15 -40 15 40Z M270 102 l12 -25 12 25Z" />
            <path d="M220 102v12 m35-12v12 m27-12v12" />
          </g>
        ) : journey.context === "village" ? (
          <g className="landscape-symbol">
            <path d="M206 106V84l18-14 18 14v22Z m42 0V83l-16-13-16 13v23 M218 106V94h10v12" />
          </g>
        ) : (
          <g className="landscape-symbol">
            <path
              d={
                journey.context === "coast"
                  ? "M211 91q12-9 24 0t24 0t24 0 M211 103q12-9 24 0t24 0t24 0"
                  : "M205 106l28-36 22 27 15-19 25 28"
              }
            />
          </g>
        )}
        <path className="illustration-fastest" d="M34 171 L326 171" />
        <text className="route-label-muted" x="90" y="198">
          Fastest route · A → C
        </text>
        <path className="illustration-scenik" d={SCENIK_DRAWING_PATH} />
        <path className="illustration-pointer" d="M89 46 L111 76" />
        <text className="route-label" x="28" y="35">
          Your Scenik route
        </text>
        <g className="illustration-stop">
          <circle cx="203" cy="124" r="12" />
          <text x="203" y="128">
            B
          </text>
        </g>
        <g className="illustration-end">
          <circle cx="34" cy="171" r="12" />
          <text x="34" y="175">
            A
          </text>
          <circle cx="326" cy="171" r="12" />
          <text x="326" y="175">
            C
          </text>
        </g>
        <text className="route-label-muted" x="18" y="216">
          Start
        </text>
        <text className="route-label-muted" x="263" y="216">
          Destination
        </text>
      </svg>
      <figcaption>
        <span>B · Worth the detour</span>
        <strong>{journey.detourPlace}</strong>
      </figcaption>
    </figure>
  );
}

export function PersonalizationLoading({
  journey,
  reducedMotion,
}: {
  journey: IllustrativeJourney;
  reducedMotion: boolean;
}) {
  return (
    <div
      className={`personalization-sequence ${reducedMotion ? "motion-still" : ""}`}
      role="status"
    >
      <svg
        className="scenik-pen-transition"
        viewBox="0 0 360 228"
        role="img"
        aria-label={`Shaping an orange Scenik route through ${journey.detourPlace.toLowerCase()}`}
      >
        <path className="pen-route" d={SCENIK_DRAWING_PATH} pathLength="1" />
        <circle className="pen-discovery" cx="203" cy="124" r="8" />
        <g
          className="scenik-pen"
          aria-hidden="true"
          transform={reducedMotion ? "translate(326 171)" : undefined}
        >
          {!reducedMotion && (
            <animateMotion path={SCENIK_DRAWING_PATH} dur="2.4s" calcMode="linear" fill="freeze" />
          )}
          <path d="M0 0 L5 -18 L12 -11 Z" fill="var(--primary)" />
          <path
            d="M5 -18 L21 -34 Q25 -38 29 -34 L32 -31 Q35 -27 31 -23 L12 -11Z"
            fill="var(--card)"
            stroke="var(--primary)"
            strokeWidth="2"
          />
        </g>
      </svg>
      <p className="personalization-closing">
        A little time for {journey.detourPlace.toLowerCase()}.
      </p>
    </div>
  );
}

export function ProfileReveal({
  journey,
  preferences,
}: {
  journey: IllustrativeJourney;
  preferences?: OnboardingPreferences;
}) {
  return (
    <div className="profile-reveal">
      <svg className="reveal-route-mark" viewBox="0 0 320 48" aria-hidden="true">
        <path
          d="M8 38 C62 38 48 10 104 10 S182 42 226 24 S280 8 312 8"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        />
        <circle cx="226" cy="24" r="4" fill="currentColor" />
      </svg>
      <h2>{journey.title}</h2>
      <p className="profile-summary">{journey.summary}</p>
      {preferences ? (
        <OnboardingSelectionSummary preferences={preferences} />
      ) : (
        <ul aria-label="Your selected preferences">
          {journey.labels.map((label) => (
            <li key={label}>{label}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export const SCENIK_VALUE_BENEFITS = [
  [
    "Make more of every drive",
    "Unlimited scenic journeys, shaped around your preferences. Every available mood and theme.",
  ],
  [
    "Take the time you choose",
    "Set your extra-time preference and plan multi-stop journeys around your day.",
  ],
  [
    "Notice what’s along the way",
    "Discoveries and Scenic Narration bring more of the journey into view.",
  ],
  ["Keep the roads you love", "Save your journeys to return to them another day."],
] as const;
export function ScenikValueBenefits() {
  return (
    <div className="scenik-value-benefits">
      {SCENIK_VALUE_BENEFITS.map(([title, copy], i) => (
        <div key={title}>
          <span aria-hidden="true">0{i + 1}</span>
          <div>
            <h2>{title}</h2>
            <p>{copy}</p>
          </div>
        </div>
      ))}
    </div>
  );
}
