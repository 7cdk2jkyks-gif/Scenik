import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getIntroductoryJourneyAccess } from "@/lib/introductory-journey.functions";
export function useIntroductoryJourney(userId: string | undefined) {
  const read = useServerFn(getIntroductoryJourneyAccess);
  return useQuery({
    queryKey: ["introductory-journey", userId],
    queryFn: () => read(),
    enabled: !!userId,
    staleTime: 0,
  });
}
