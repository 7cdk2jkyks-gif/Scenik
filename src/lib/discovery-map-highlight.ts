export type DiscoveryMapPlace = { lat: number; lng: number; name: string };
/** Presentation on an existing map only; never constructs a map or requests a route. */
export function highlightDiscovery(
  map: { panTo: (point: { lat: number; lng: number }) => void; setZoom: (zoom: number) => void },
  createMarker: (options: Record<string, unknown>) => { setMap: (map: unknown | null) => void },
  place: DiscoveryMapPlace | null | undefined,
  navigating: boolean,
  offline: boolean,
): (() => void) | undefined {
  if (
    !place ||
    navigating ||
    offline ||
    !Number.isFinite(place.lat) ||
    Math.abs(place.lat) > 90 ||
    !Number.isFinite(place.lng) ||
    Math.abs(place.lng) > 180
  )
    return;
  const position = { lat: place.lat, lng: place.lng };
  const marker = createMarker({ map, position, title: place.name, label: "★", zIndex: 1000 });
  map.panTo(position);
  map.setZoom(16);
  return () => marker.setMap(null);
}
