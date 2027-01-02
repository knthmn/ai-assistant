import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { cn } from "cn";
import type { ComponentProps, ReactNode } from "react";

const Menu = MenuPrimitive.Root;
const MenuTrigger = MenuPrimitive.Trigger;
const createMenuHandle = MenuPrimitive.createHandle;

function MenuPopup({
  align = "end",
  anchor,
  children,
  ...props
}: ComponentProps<typeof MenuPrimitive.Popup> & {
  align?: "start" | "center" | "end";
  anchor?: MenuPrimitive.Positioner.Props["anchor"];
  children: ReactNode;
}) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner
        align={align}
        {...(anchor === undefined ? {} : { anchor })}
        sideOffset={4}
        className="z-50 outline-none"
      >
        <MenuPrimitive.Popup
          className="min-w-44 origin-(--transform-origin) rounded-xl bg-popover p-1 text-sm text-popover-foreground shadow-lg outline-none"
          {...props}
        >
          {children}
        </MenuPrimitive.Popup>
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  );
}

function MenuItem({
  variant = "default",
  className,
  ...props
}: ComponentProps<typeof MenuPrimitive.Item> & {
  variant?: "default" | "destructive";
}) {
  return (
    <MenuPrimitive.Item
      className={cn(
        "flex min-h-9 cursor-default pointer-coarse:min-h-11 items-center gap-2 rounded-lg px-2.5 outline-none select-none data-disabled:opacity-50 data-highlighted:bg-muted [&_svg]:size-4 [&_svg]:shrink-0",
        variant === "destructive" &&
          "text-destructive data-highlighted:bg-destructive/10",
        className,
      )}
      {...props}
    />
  );
}

function MenuSeparator({ className }: { className?: string }) {
  return (
    <MenuPrimitive.Separator className={cn("my-1 h-px bg-border", className)} />
  );
}

export {
  createMenuHandle,
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
};
