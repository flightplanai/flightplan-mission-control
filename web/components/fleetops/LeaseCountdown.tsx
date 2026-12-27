import { Badge } from "@/components/ui";
import { cx } from "@/lib/format";
import {
  formatClockDuration,
  formatCountdown,
  leaseStatusTone,
  type LeaseEffectiveStatus,
} from "@/lib/leasesQueue";

export function LeaseCountdown({
  remainingSeconds,
  status,
}: {
  remainingSeconds: number;
  status: LeaseEffectiveStatus | string;
}) {
  const expired = status !== "active" || remainingSeconds <= 0;
  return (
    <div className="flex items-center gap-2">
      <span
        className={cx(
          "inline-block min-w-[3.4rem] font-mono text-sm font-medium tabular-nums",
          expired ? "text-faint" : remainingSeconds < 60 ? "text-amber-200" : "text-accent",
        )}
        title={status === "active" ? `Expires in ${formatCountdown(remainingSeconds)}` : status}
      >
        {status === "active" ? formatClockDuration(remainingSeconds) : "--:--"}
      </span>
      <Badge tone={leaseStatusTone(status)} dot={status === "active"}>
        {status}
      </Badge>
    </div>
  );
}
