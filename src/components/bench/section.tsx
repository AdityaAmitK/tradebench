"use client";

import { useId, type ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { CardAction, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FilterField } from "@/components/bench/page-header";
import { cn } from "@/lib/utils";

export function SectionHeading({ title, description, actions }: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <CardHeader className="flex flex-wrap items-start justify-between gap-x-5 gap-y-2 border-b border-border pb-4">
      <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
        <CardTitle><h2>{title}</h2></CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </div>
      {actions && <CardAction className="max-w-full self-center">{actions}</CardAction>}
    </CardHeader>
  );
}

export function BenchAlert({ title, children, className, warning }: {
  title: string;
  children: ReactNode;
  className?: string;
  warning?: boolean;
}) {
  return (
    <Alert variant={warning ? "default" : "destructive"} className={cn(warning && "border-frontier/30 bg-frontier-soft", className)}>
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}

export function BenchSelect({ label, value, onChange, options, disabled, className }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string; disabled?: boolean }[];
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  return (
    <FilterField label={label} htmlFor={id} className={className}>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id={id} className="min-h-11 w-full min-w-0">
          <SelectValue placeholder="Select an option" />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {options.map((item) => (
              <SelectItem key={item.value} value={item.value} disabled={item.disabled}>
                {item.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </FilterField>
  );
}
