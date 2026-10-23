import { cn } from "cn";
import type { ComponentProps } from "react";

const fieldClass =
  "rounded-lg border border-input bg-card px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 aria-invalid:border-destructive";

function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      className={cn(fieldClass, "h-10 read-only:opacity-60", className)}
      {...props}
    />
  );
}

function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      className={cn(fieldClass, "py-2 read-only:opacity-60", className)}
      {...props}
    />
  );
}

function NativeSelect({ className, ...props }: ComponentProps<"select">) {
  return <select className={cn(fieldClass, "h-10", className)} {...props} />;
}

export { Input, NativeSelect, Textarea };
