import { mapDiscoveryPlaceData, type GooglePlaceAttribution } from "@/lib/discovery-place-data";
import { useRef, useState } from "react";
import { MapPin, Star, ArrowLeft, ArrowUpRight } from "lucide-react";
import {
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetTitle,
  SheetDescription,
  SheetClose,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { discoveryCardPresentation, type JourneyTimelineEvent } from "@/lib/journey-timeline";

function GooglePlaceCredits({ attributions }: { attributions?: GooglePlaceAttribution[] }) {
  return (
    <div className="mt-4 space-y-1 text-xs font-normal text-[#5E5E5E]">
      <p>
        Place information from{" "}
        <span translate="no" className="whitespace-nowrap font-sans">
          Google Maps
        </span>
      </p>
      {attributions?.map((credit, index) => (
        <p key={`${credit.provider}-${index}`}>
          {credit.providerUri ? (
            <a
              href={credit.providerUri}
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2"
            >
              {credit.provider}
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          ) : (
            credit.provider
          )}
        </p>
      ))}
    </div>
  );
}

/** Uses journey evidence only. Category copy is not a place-specific attraction claim. */
export function FeaturedDiscoveryCard({
  place,
  onShowMap,
}: {
  place: JourneyTimelineEvent;
  onShowMap?: (place: { lat: number; lng: number; name: string }) => void;
}) {
  const mapRequested = useRef(false);
  const [photoFailed, setPhotoFailed] = useState(false);
  const category = discoveryCardPresentation(place, photoFailed);
  const { googlePlaceDetails: details, googleAttributions } = mapDiscoveryPlaceData({
    ...place.googlePlaceDetails,
    attributions: place.googleAttributions,
  });
  const rating =
    Number.isFinite(place.rating) && place.rating! >= 0 && place.rating! <= 5
      ? place.rating
      : undefined;
  const reviews =
    Number.isInteger(place.userRatingCount) && place.userRatingCount! >= 0
      ? place.userRatingCount
      : undefined;
  const location =
    place.location &&
    Number.isFinite(place.location.lat) &&
    Math.abs(place.location.lat) <= 90 &&
    Number.isFinite(place.location.lng) &&
    Math.abs(place.location.lng) <= 180
      ? place.location
      : undefined;
  // Reuse only the photo already included on the card; no Places/detail lookup.
  const photo = category.showPhoto ? (
    <img
      src={place.photoUrl}
      alt={`${place.name}, ${category.label}`}
      className="aspect-[16/7] w-full object-cover"
      onError={() => setPhotoFailed(true)}
    />
  ) : null;
  return (
    <Sheet>
      <div className="min-w-0">
        <SheetTrigger asChild>
          <button
            type="button"
            aria-label={`View discovery: ${place.name}`}
            className="block w-full overflow-hidden rounded-2xl border border-border bg-background text-left shadow-sm transition hover:border-primary/50 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            {photo}
            <span className="flex items-start gap-3 p-4">
              {!photo && (
                <MapPin className="mt-1 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block break-words font-serif text-base font-semibold text-ink">
                  {place.name}
                </span>
                <span className="mt-1 block text-xs font-medium text-primary">
                  {category.label}
                </span>

                {rating != null && (
                  <span className="mt-3 flex items-center gap-1 text-xs text-ink">
                    <Star className="h-3 w-3" aria-hidden="true" />
                    {rating.toFixed(1)} / 5
                    {reviews != null ? ` · ${reviews.toLocaleString()} reviews` : ""}
                  </span>
                )}
                <span className="mt-3 flex items-center gap-1 text-xs font-semibold text-primary">
                  Explore discovery <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </span>
              </span>
            </span>
          </button>
        </SheetTrigger>
        <GooglePlaceCredits attributions={googleAttributions} />
      </div>
      <SheetContent
        side="bottom"
        closeButtonClassName="flex h-11 w-11 min-w-11 items-center justify-center rounded-full border border-border bg-background opacity-100"
        onCloseAutoFocus={(event) => {
          if (mapRequested.current) {
            event.preventDefault();
            mapRequested.current = false;
          }
        }}
        className="mx-auto max-h-[90dvh] max-w-2xl overflow-y-auto overscroll-contain rounded-t-3xl border-primary/15 bg-background px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-10 sm:px-8"
      >
        <div className="overflow-hidden rounded-2xl">{photo}</div>
        <div className="py-6">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">
            {category.label}
          </p>
          <SheetTitle className="mt-2 break-words font-serif text-3xl text-ink">
            {place.name}
          </SheetTitle>
          <SheetDescription className="sr-only">Details for {place.name}.</SheetDescription>
          {details?.formattedAddress && (
            <address className="mt-4 text-sm not-italic leading-relaxed text-muted-foreground">
              {details.formattedAddress}
            </address>
          )}
          {details?.websiteUri && (
            <a
              href={details.websiteUri}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary underline underline-offset-4"
            >
              Visit website
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          )}
          {details?.regularOpeningHours && (
            <section
              className="mt-6 rounded-2xl border border-border p-4"
              aria-label="Regular opening hours"
            >
              <h3 className="font-serif text-lg">Regular opening hours</h3>
              <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
                {details.regularOpeningHours.weekdayDescriptions.map((day, i) => (
                  <li key={i}>{day}</li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-muted-foreground">
                Regular schedule supplied by Google Maps; special dates may differ.
              </p>
            </section>
          )}
          {(rating != null || reviews != null) && (
            <dl className="mt-6 flex flex-wrap gap-8 rounded-2xl bg-muted/40 p-4">
              {rating != null && (
                <div>
                  <dt className="text-xs text-muted-foreground">Rating</dt>
                  <dd className="mt-1 font-serif text-xl">
                    {rating.toFixed(1)} <span className="text-sm">/ 5</span>
                  </dd>
                </div>
              )}
              {reviews != null && (
                <div>
                  <dt className="text-xs text-muted-foreground">Reviews</dt>
                  <dd className="mt-1 font-serif text-xl">{reviews.toLocaleString()}</dd>
                </div>
              )}
            </dl>
          )}
          {location && onShowMap && (
            <SheetClose asChild>
              <Button
                variant="outline"
                className="mt-6 w-full"
                onClick={() => {
                  mapRequested.current = true;
                  onShowMap({ ...location, name: place.name });
                }}
              >
                <MapPin className="mr-2 h-4 w-4" aria-hidden="true" />
                Show on journey map
              </Button>
            </SheetClose>
          )}
        </div>
        <GooglePlaceCredits attributions={googleAttributions} />
        <SheetClose asChild>
          <Button variant="outline" className="mt-4 w-full">
            <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
            Back to journey
          </Button>
        </SheetClose>
      </SheetContent>
    </Sheet>
  );
}
