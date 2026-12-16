import { SCENIK_MOODS, SCENIK_THEMES } from "./journey-preferences";

// Never fetch private route text/geometry for public serialization. This applies
// on every read, including records published before this boundary existed.
export const PUBLIC_ROUTE_COLS =
  "id,user_id,mood,theme,extra_minutes,scenic_score,like_count,rating_avg,rating_count,created_at";

type SummarySource = {
  id: string;
  user_id: string;
  mood: string;
  theme: string;
  extra_minutes: number;
  scenic_score: number;
  like_count: number;
  rating_avg: number;
  rating_count: number;
  created_at: string;
};

function preferences(value: string, allowed: readonly string[]) {
  return [...new Set(value.split(",").map((part) => part.trim()))]
    .filter((part) => allowed.includes(part))
    .slice(0, 2)
    .join(", ");
}

export function publicRouteSummary(row: SummarySource) {
  const mood = preferences(row.mood, SCENIK_MOODS);
  const theme = preferences(row.theme, SCENIK_THEMES);
  // Titles, narratives and waypoint descriptions can contain endpoint names or
  // arbitrary private text. A denylist or address-string replacement is unsafe.
  return {
    id: row.id,
    user_id: row.user_id,
    title: theme ? `${theme} journey` : "Scenic journey",
    mood,
    theme,
    extra_minutes: row.extra_minutes,
    scenic_score: row.scenic_score,
    like_count: row.like_count,
    rating_avg: row.rating_avg,
    rating_count: row.rating_count,
    created_at: row.created_at,
    start_address: "Start private",
    end_address: "Destination private",
    narrative: "Exact locations and private journey details are not shared.",
  };
}
