import { isNativePlatform } from "./native";
import { getLocationAuthority, type LocationFix } from "./location-authority";
export type Coords = { lat: number; lng: number };

export async function getLocationFix(
  highAccuracy: boolean,
  requestPermission = false,
): Promise<LocationFix> {
  if (isNativePlatform() && requestPermission) {
    const { Geolocation } = await import("@capacitor/geolocation");
    if ((await Geolocation.checkPermissions()).location !== "granted") {
      if (
        (await Geolocation.requestPermissions({ permissions: ["location"] })).location !== "granted"
      )
        throw Object.assign(new Error("LOCATION_PERMISSION_DENIED"), { code: 1 });
    }
  }
  const geo = await getLocationAuthority();
  return new Promise((resolve, reject) =>
    geo.getCurrentPosition(
      (p) => {
        if (
          !Number.isFinite(p.coords.latitude) ||
          Math.abs(p.coords.latitude) > 90 ||
          !Number.isFinite(p.coords.longitude) ||
          Math.abs(p.coords.longitude) > 180 ||
          !Number.isFinite(p.coords.accuracy) ||
          p.coords.accuracy < 0 ||
          !Number.isFinite(p.timestamp)
        ) {
          reject(new Error("LOCATION_UNAVAILABLE"));
          return;
        }
        resolve({
          lat: p.coords.latitude,
          lng: p.coords.longitude,
          accuracy: p.coords.accuracy,
          timestamp: p.timestamp,
          source: isNativePlatform() ? "native" : "web",
        });
      },
      reject,
      {
        enableHighAccuracy: highAccuracy,
        timeout: highAccuracy ? 12000 : 6000,
        maximumAge: highAccuracy ? 0 : 60000,
      },
    ),
  );
}
/** Only the explicit origin action opts into native permission acquisition. */
export async function getFastLocation(requestPermission = false): Promise<LocationFix> {
  try {
    return await getLocationFix(false, requestPermission);
  } catch (error) {
    if ((error as { code?: number })?.code === 1) throw error;
    return getLocationFix(true, requestPermission);
  }
}
