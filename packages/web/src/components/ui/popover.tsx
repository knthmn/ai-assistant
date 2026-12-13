import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { cn } from "cn";
import type { ComponentProps } from "react";

const Popover = PopoverPrimitive.Root;
const PopoverTrigger = PopoverPrimitive.Trigger;

function PopoverPopup({
  align = "center",
  className,
  ...props
}: ComponentProps<typeof PopoverPrimitive.Popup> & {
  align?: "start" | "center" | "end";
}) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Positioner
        align={align}
        sideOffset={6}
        className="isolate z-50 outline-none"
      >
        <PopoverPrimitive.Popup
          className={cn(
            "max-w-(--available-width) origin-(--transform-origin) rounded-xl bg-popover p-4 text-sm text-popover-foreground shadow-lg ring-1 ring-foreground/10 outline-none",
            className,
          )}
          {...props}
        />
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
}

export { Popover, PopoverPopup, PopoverTrigger };
