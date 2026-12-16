import { useEffect, useRef } from "react";
import type { IllustrativeJourney } from "@/lib/illustrative-journey";
import { ScenicIllustration } from "./PersonalizedJourney";

export function JourneySketch({
  journey,
  reducedMotion,
  onComplete,
}: {
  journey: IllustrativeJourney;
  reducedMotion: boolean;
  onComplete?: () => void;
}) {
  const complete = useRef(onComplete);
  useEffect(() => {
    complete.current = onComplete;
  }, [onComplete]);
  useEffect(() => {
    const timer = window.setTimeout(() => complete.current?.(), reducedMotion ? 0 : 1800);
    return () => window.clearTimeout(timer);
  }, [reducedMotion]);
  return (
    <div className="journey-explanation">
      <ScenicIllustration journey={journey} animate={!reducedMotion} />
      <p>A little longer, for something worth seeing along the way.</p>
    </div>
  );
}
