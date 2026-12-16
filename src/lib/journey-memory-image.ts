import { SCENIK_LOGO_PATHS } from "./scenik-logo-paths";
import { memoryDetails } from "./journey-memories";
export type JourneyImageFormat = "postcard";
export type JourneyImageSize = "story";
export type JourneyImageData = {
  score: number | null;
  synthetic?: true;
  source: "completed" | "saved" | "manual";
  mood?: string;
  theme?: string;
  navigationSeconds?: number;
};
export const JOURNEY_IMAGE_SIZES = { story: { width: 1080, height: 1920 } } as const;
export function prepareJourneyImage(input: {
  scenicScore: number;
  synthetic?: true;
  source: "completed" | "saved" | "manual";
  mood?: string;
  theme?: string;
  navigationSeconds?: number;
}): JourneyImageData {
  return {
    ...(input.synthetic === true ? { synthetic: true as const } : {}),
    ...memoryDetails({
      score: input.scenicScore,
      source: input.source,
      mood: input.mood,
      theme: input.theme,
    }),
    ...(Number.isFinite(input.navigationSeconds) && input.navigationSeconds! >= 0
      ? { navigationSeconds: Math.round(input.navigationSeconds!) }
      : {}),
  };
}
/** Canvas is also the editor preview: no separate HTML postcard layout. */
export function drawJourneyImage(
  canvas: HTMLCanvasElement,
  data: JourneyImageData,
  photo: CanvasImageSource,
  includeDetails = true,
) {
  canvas.width = 1080;
  canvas.height = 1920;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("Image preview unavailable.");
  const cream = "#FBF0E0",
    brown = "#382A20",
    orange = "#B64D25";
  const round = (
    x: number,
    y: number,
    w: number,
    h: number,
    radius: number,
    fill: string,
    border = false,
  ) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fillStyle = fill;
    ctx.fill();
    if (border) {
      ctx.strokeStyle = "#F0DCC8";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  };
  const text = (value: string, x: number, y: number, size: number, serif = false) => {
    ctx.fillStyle = brown;
    ctx.font = `${serif ? "500 " : ""}${size}px ${serif ? "Fraunces, Georgia, serif" : "Inter, Arial, sans-serif"}`;
    ctx.fillText(value, x, y);
  };
  const brand = (x: number, y: number, size: number) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size / 100, size / 100);
    ctx.strokeStyle = orange;
    ctx.fillStyle = orange;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    SCENIK_LOGO_PATHS.forEach((d, i) => {
      const path = new Path2D(d);
      if (i === 3) ctx.fill(path);
      else {
        ctx.lineWidth = i === 0 ? 6 : 5;
        ctx.stroke(path);
      }
    });
    ctx.restore();
    ctx.textAlign = "left";
    text("Scenik", x + size + 8, y + size * 0.76, size * 0.68, true);
  };
  const details = memoryDetails(data);
  const time =
    Number.isFinite(data.navigationSeconds) && data.navigationSeconds! >= 0
      ? `${Math.round(data.navigationSeconds! / 60)} min`
      : null;
  const tiles = includeDetails
    ? [
        {
          label: "Scenic Score",
          value: details.score === null ? null : `${details.score} / 100`,
          icon: "score",
        },
        { label: "Time", value: time, icon: "clock" },
        { label: "Mood", value: details.mood ?? null, icon: "heart" },
        {
          label: "Theme",
          value: details.theme ?? null,
          icon: details.theme?.split(" · ")[0] ?? "theme",
        },
      ]
    : [];
  const hasMetrics = tiles.some((t) => t.value !== null);
  const panelY = hasMetrics ? 1330 : 1780;
  ctx.clearRect(0, 0, 1080, 1920);
  round(0, 0, 1080, 1920, 64, cream);
  ctx.beginPath();
  ctx.roundRect(2, 2, 1076, 1916, 62);
  ctx.strokeStyle = "#B99B7E";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(20, 20, 1040, 1880, 48);
  ctx.clip();
  const image = photo as HTMLImageElement;
  const w = image.naturalWidth || image.width,
    h = image.naturalHeight || image.height;
  const photoHeight = panelY + 40 - 20,
    scale = Math.max(1040 / w, photoHeight / h);
  ctx.drawImage(
    photo,
    20 + (1040 - w * scale) / 2,
    20 + (photoHeight - h * scale) / 2,
    w * scale,
    h * scale,
  );
  // Opaque panel covers all photograph beneath it, including its rounded corners.
  round(20, panelY, 1040, 1920 - panelY, 64, "#EBDCC8");
  ctx.fillStyle = "#EBDCC8";
  ctx.fillRect(20, panelY + 64, 1040, 1920 - panelY - 64);
  ctx.restore();
  brand(48, 51, 76);
  const icon = (kind: string, x: number, y: number) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1.4, 1.4);
    ctx.strokeStyle = orange;
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    if (kind === "heart") {
      ctx.moveTo(24, 40);
      ctx.bezierCurveTo(-14, 15, 5, -7, 24, 10);
      ctx.bezierCurveTo(43, -7, 62, 15, 24, 40);
    } else if (kind === "clock") {
      ctx.arc(24, 24, 20, 0, Math.PI * 2);
      ctx.moveTo(24, 10);
      ctx.lineTo(24, 24);
      ctx.lineTo(34, 30);
    } else if (kind === "coastal" || kind === "lakes & rivers") {
      for (let y = 8; y <= 40; y += 16) {
        ctx.moveTo(0, y);
        ctx.bezierCurveTo(8, y - 10, 16, y + 10, 24, y);
        ctx.bezierCurveTo(32, y - 10, 40, y + 10, 48, y);
      }
    } else if (kind === "forest") {
      ctx.moveTo(24, 0);
      ctx.lineTo(4, 30);
      ctx.lineTo(44, 30);
      ctx.closePath();
      ctx.moveTo(24, 30);
      ctx.lineTo(24, 46);
    } else if (kind === "historic" || kind === "villages") {
      ctx.moveTo(2, 20);
      ctx.lineTo(24, 2);
      ctx.lineTo(46, 20);
      ctx.moveTo(8, 18);
      ctx.lineTo(8, 44);
      ctx.lineTo(40, 44);
      ctx.lineTo(40, 18);
    } else {
      ctx.moveTo(0, 42);
      ctx.lineTo(18, 8);
      ctx.lineTo(30, 28);
      ctx.lineTo(38, 16);
      ctx.lineTo(48, 42);
      ctx.closePath();
    }
    ctx.stroke();
    ctx.restore();
  };
  tiles.forEach((tile, i) => {
    if (tile.value === null) return;
    const x = 56 + (i % 2) * 498,
      y = 1358 + Math.floor(i / 2) * 190;
    ctx.save();
    ctx.shadowColor = "rgba(151, 93, 48, 0.04)";
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
    round(x, y, 470, 170, 48, "#FCEFE1", true);
    ctx.restore();
    ctx.beginPath();
    ctx.arc(x + 84, y + 85, 61, 0, Math.PI * 2);
    ctx.fillStyle = "#FBE0C8";
    ctx.fill();
    icon(tile.icon, x + 50, y + 51);
    ctx.textAlign = "left";
    text(tile.label, x + 182, y + 57, 25);
    // Wrap values instead of horizontally distorting them; retain every canonical selection.
    const displayValue =
      tile.label === "Mood" || tile.label === "Theme"
        ? tile.value.replace(/\b[a-z]/g, (c) => c.toUpperCase())
        : tile.value;
    const words = displayValue.split(" ");
    let size = 56,
      lines: string[] = [];
    do {
      ctx.font = `500 ${size}px Fraunces, Georgia, serif`;
      lines = [];
      let line = "";
      for (const word of words) {
        const next = line ? line + " " + word : word;
        if (line && ctx.measureText(next).width > 262) {
          lines.push(line);
          line = word;
        } else line = next;
      }
      if (line) lines.push(line);
      if (lines.length * (size + 3) <= 90) break;
      size -= 2;
    } while (size >= 16);
    ctx.textAlign = "left";
    lines.forEach((line, n) =>
      text(line, x + 182, y + (lines.length === 1 ? 126 : 66 + size) + n * (size + 3), size, true),
    );
  });
  if (hasMetrics) {
    ctx.beginPath();
    ctx.moveTo(76, 1752);
    ctx.lineTo(1004, 1752);
    ctx.strokeStyle = "#EDD7C1";
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  brand(796, 1792, 68);
  if (data.synthetic === true) {
    ctx.textAlign = "left";
    text("SYNTHETIC TEST — NOT A REAL JOURNEY", 76, 1884, 25);
  }
}
export async function journeyImageFile(canvas: HTMLCanvasElement): Promise<File> {
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(Error("Couldn't create the image."))),
      "image/png",
    ),
  );
  return new File([blob], "scenik-postcard.png", { type: "image/png" });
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
