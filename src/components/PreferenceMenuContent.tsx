import type { ComponentProps } from "react";
import { DropdownMenuContent } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

/** Shared, thumb-friendly viewport budget for Plan and Surprise preference menus. */
export function PreferenceMenuContent({
  className,
  ...props
}: ComponentProps<typeof DropdownMenuContent>) {
  return (
    <DropdownMenuContent
      align="start"
      collisionPadding={16}
      sideOffset={8}
      className={cn(
        "max-h-[min(15rem,42dvh,var(--radix-dropdown-menu-content-available-height))] w-[var(--radix-dropdown-menu-trigger-width)] min-w-[min(15rem,calc(100vw-2rem))] max-w-[calc(100vw-2rem)] overflow-y-auto overscroll-contain rounded-2xl p-1.5 shadow-paper [&_[role^=menuitem]]:min-h-11 [&_[role^=menuitem]]:rounded-xl",
        className,
      )}
      {...props}
    />
  );
}
