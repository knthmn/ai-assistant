import type { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox";
import { type ReactNode, useId } from "react";

import { Checkbox } from "@/components/ui/checkbox";

export function Field({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-1.5">{children}</div>;
}

export function FieldLabel({
  htmlFor,
  children,
}: {
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <label htmlFor={htmlFor} className="text-sm font-medium">
      {children}
    </label>
  );
}

export function FieldHelp({
  id,
  children,
}: {
  id?: string;
  children: ReactNode;
}) {
  return (
    <p id={id} className="text-sm text-pretty text-muted-foreground">
      {children}
    </p>
  );
}

export function FieldError({
  id,
  children,
}: {
  id?: string;
  children: ReactNode;
}) {
  return (
    <p id={id} className="text-sm text-destructive">
      {children}
    </p>
  );
}

export function CheckboxField({
  label,
  help,
  ...props
}: Omit<CheckboxPrimitive.Root.Props, "id" | "children"> & {
  label: ReactNode;
  help?: ReactNode;
}) {
  const id = useId();
  const helpId = useId();

  return (
    <div className="flex items-start gap-2.5">
      <Checkbox
        id={id}
        aria-describedby={help === undefined ? undefined : helpId}
        className="mt-0.5"
        {...props}
      />
      <div className="flex flex-col gap-0.5">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {help === undefined ? null : <FieldHelp id={helpId}>{help}</FieldHelp>}
      </div>
    </div>
  );
}
