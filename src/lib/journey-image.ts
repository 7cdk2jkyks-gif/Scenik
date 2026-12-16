import { decodePolyline } from "./polyline";

export type JourneyImageFormat = "route" | "postcard";
type Point = { x: number; y: number };
export type JourneyImageData = {
  segments: Array<[Point, Point]>;
  distanceLabel: string | null;
  durationLabel: string | null;
  score: number | null;
};
export const JOURNEY_IMAGE_SIZE = { width: 1080, height: 1920 } as const;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
function distanceToSegment(p: Point, a: Point, b: Point) {
  const d = distance(a, b) ** 2;
  const t = d
    ? Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / d))
    : 0;
  return distance(p, { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
}

/** No names, addresses, ids, discovery claims or geographic coordinates reach the renderer. */
export function prepareJourneyImage(input: {
  encodedPolyline: string;
  distanceMeters: number;
  durationSeconds: number;
  scenicScore: number;
}): JourneyImageData {
  let segments: JourneyImageData["segments"] = [];
  // Reject truncated/invalid groups before using the existing route decoder.
  const groups = input.encodedPolyline.match(/[\x5f-\x7e]*[\x3f-\x5e]/g) ?? [];
  if (
    input.encodedPolyline.length <= 300_000 &&
    groups.length % 2 === 0 &&
    groups.every((g) => g.length <= 6) &&
    groups.join("") === input.encodedPolyline
  ) {
    const coords = decodePolyline(input.encodedPolyline);
    if (
      coords.length >= 3 &&
      coords.every(
        (p) =>
          Number.isFinite(p.lat) &&
          Number.isFinite(p.lng) &&
          Math.abs(p.lat) < 80 &&
          Math.abs(p.lng) <= 180,
      )
    ) {
      const origin = coords[0];
      const points = coords.map((p) => ({
        x: (p.lng - origin.lng) * 111_320 * Math.cos((origin.lat * Math.PI) / 180),
        y: -(p.lat - origin.lat) * 111_320,
      }));
      const lengths = [0];
      for (let i = 1; i < points.length; i++)
        lengths.push(lengths[i - 1] + distance(points[i - 1], points[i]));
      const total = lengths[lengths.length - 1];
      const trim = Math.max(500, total * 0.1);
      // Reject dateline/implausible jumps; never substitute a straight waypoint route.
      if (points.every((p, i) => !i || distance(p, points[i - 1]) < 100_000)) {
        for (let i = 1; i < points.length; i++) {
          const a = points[i - 1],
            b = points[i];
          if (lengths[i - 1] < trim || lengths[i] > total - trim) continue;
          // Also hide later revisits/crossings of either endpoint's privacy zone.
          if ([points[0], points[points.length - 1]].some((p) => distanceToSegment(p, a, b) < 500))
            continue;
          segments.push([a, b]);
        }
      }
      if (segments.length) {
        let minX = Infinity,
          maxX = -Infinity,
          minY = Infinity,
          maxY = -Infinity;
        for (const pair of segments)
          for (const p of pair) {
            minX = Math.min(minX, p.x);
            maxX = Math.max(maxX, p.x);
            minY = Math.min(minY, p.y);
            maxY = Math.max(maxY, p.y);
          }
        const scale = Math.max(maxX - minX, maxY - minY, 1);
        segments = segments.map(
          (pair) =>
            pair.map((p) => ({
              x: (p.x - (minX + maxX) / 2) / scale,
              y: (p.y - (minY + maxY) / 2) / scale,
            })) as [Point, Point],
        );
      }
    }
  }
  const positive = (n: number) => Number.isFinite(n) && n > 0;
  return {
    segments,
    distanceLabel: positive(input.distanceMeters)
      ? `${(input.distanceMeters / 1609.344).toFixed(1)} miles`
      : null,
    durationLabel: positive(input.durationSeconds)
      ? `${Math.round(input.durationSeconds / 60)} min`
      : null,
    score:
      Number.isFinite(input.scenicScore) && input.scenicScore >= 0 && input.scenicScore <= 100
        ? Math.round(input.scenicScore)
        : null,
  };
}

export function drawJourneyImage(
  canvas: HTMLCanvasElement,
  data: JourneyImageData,
  format: JourneyImageFormat,
) {
  canvas.width = JOURNEY_IMAGE_SIZE.width;
  canvas.height = JOURNEY_IMAGE_SIZE.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Image preview is unavailable on this device.");
  const dark = format === "postcard";
  const ink = dark ? "#fbf0e0" : "#173b32";
  ctx.fillStyle = dark ? "#173b32" : "#fbf0e0";
  ctx.fillRect(0, 0, 1080, 1920);
  ctx.strokeStyle = dark ? "#a6b998" : "#b3baa7";
  ctx.lineWidth = 2;
  ctx.strokeRect(48, 48, 984, 1824);
  const text = (value: string, y: number, size = 32, serif = false) => {
    ctx.fillStyle = ink;
    ctx.textAlign = "center";
    ctx.font = `${size}px ${serif ? "Georgia, serif" : "Arial, sans-serif"}`;
    ctx.fillText(value, 540, y, 900);
  };
  text("Scenik", 190, 88, true);
  text("MADE FOR THE JOURNEY", 255, 25);
  if (format === "route") {
    text("The scenic line", 425, 68, true);
    text("Loaded route · private endpoints hidden", 492, 28);
    ctx.strokeStyle = "#315b48";
    ctx.lineWidth = 9;
    ctx.lineCap = "round";
    for (const [a, b] of data.segments) {
      ctx.beginPath();
      ctx.moveTo(540 + a.x * 800, 1000 + a.y * 800);
      ctx.lineTo(540 + b.x * 800, 1000 + b.y * 800);
      ctx.stroke();
    }
    if (!data.segments.length) text("Route line hidden for privacy", 1000, 34);
    text("Route illustration, not a recorded driving track", 1480, 25);
  } else {
    text("Take the", 650, 100, true);
    text("scenic route.", 785, 100, true);
    ctx.strokeStyle = "#a6b998";
    ctx.beginPath();
    ctx.moveTo(420, 900);
    ctx.lineTo(660, 900);
    ctx.stroke();
    if (data.score !== null) {
      text(String(data.score), 1160, 180, true);
      text("SCENIK SCENIC SCORE / 100", 1240, 27);
    }
    text("A little more journey.", 1430, 45, true);
  }
  const metrics = [data.distanceLabel, data.durationLabel].filter(Boolean).join("  ·  ");
  if (metrics) {
    text(metrics, 1590, 42);
    text("Route estimates · not measured travel", 1640, 25);
  }
  // Non-map route content attribution stays attached to the exported pixels.
  ctx.fillStyle = dark ? "#ffffff" : "#1f1f1f";
  ctx.font = "28px Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("Route data: Google Maps", 540, 1720);
  text("goscenik.com", 1810, 28);
}

export async function journeyImageFile(
  canvas: HTMLCanvasElement,
  format: JourneyImageFormat,
): Promise<File> {
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Couldn't create the image. Please try again."))),
      "image/png",
    ),
  );
  return new File([blob], `scenik-${format}.png`, { type: "image/png" });
}

export function supportsImageShare(
  file: File,
  nav: Pick<Navigator, "share" | "canShare"> = navigator,
) {
  try {
    return (
      typeof nav.share === "function" &&
      typeof nav.canShare === "function" &&
      nav.canShare({ files: [file] })
    );
  } catch {
    return false;
  }
}
