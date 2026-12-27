import { Badge } from "@/components/ui";
import { availabilityLabel, availabilityTone } from "@/lib/leasesQueue";

export function AvailabilityBadge({ availability }: { availability: string | null | undefined }) {
  return (
    <Badge tone={availabilityTone(availability)} dot>
      {availabilityLabel(availability)}
    </Badge>
  );
}
