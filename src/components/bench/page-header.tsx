import { cn } from "@/lib/utils";
import { Field, FieldLabel } from "@/components/ui/field";

/** Page masthead: mono instrument label, tight display title, one line of context. */
export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  className,
}: {
  eyebrow: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn(
        "flex flex-col gap-4 pb-6 pt-8 sm:pt-10 lg:flex-row lg:items-end lg:justify-between",
        className
      )}
    >
      <div className="flex min-w-0 max-w-3xl flex-col gap-2">
        <p className="eyebrow flex items-center gap-2">
          <span aria-hidden className="inline-block size-1.5 rounded-[2px] bg-primary" />
          {eyebrow}
        </p>
        <h1 className="text-balance text-[28px] font-semibold leading-[1.1] tracking-[-0.025em] sm:text-[34px]">
          {title}
        </h1>
        {description ? (
          <p className="text-pretty text-[14.5px] leading-relaxed text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

/** Labelled filter control (label above control) built on shadcn Field. */
export function FilterField({
  label,
  htmlFor,
  children,
  className,
}: {
  label: string;
  htmlFor?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Field className={cn("min-w-0 gap-1.5", className)}>
      <FieldLabel htmlFor={htmlFor} className="eyebrow">
        {label}
      </FieldLabel>
      {children}
    </Field>
  );
}
