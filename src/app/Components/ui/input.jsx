import * as React from "react";
import { cn } from "@/app/lib/utils";

// A controlled `type="number"` input whose real value is literally 0 renders the
// digit "0" in the box, which forces the user to delete it before typing — across
// this app that's every quantity/rate/discount/etc. field starting at 0. Rather
// than fix each of the ~85 call sites' local state, this is handled once here:
// when value is exactly 0 (number or string), render the box empty and show "0"
// as a greyed placeholder instead (or the field's own placeholder, if it set one
// — e.g. "0.00", "e.g. 8 (Leave empty for default)" — those are left untouched).
// The underlying value in state is still 0 the whole time; only what's painted in
// the box changes, so no onChange/parsing logic anywhere needs to change. Fields
// whose empty state is already represented as "", null, or undefined (not 0) are
// completely unaffected — this only ever intercepts a literal zero.
function Input({ className, type, value, placeholder, ...props }) {
    const isZeroNumber = type === "number" && (value === 0 || value === "0");
    return (<input
        type={type}
        data-slot="input"
        value={isZeroNumber ? "" : value}
        placeholder={isZeroNumber ? (placeholder ?? "0") : placeholder}
        className={cn("file:text-foreground placeholder:text-muted-foreground/60 selection:bg-primary selection:text-primary-foreground border-input h-10 w-full min-w-0 rounded-lg border bg-background px-3.5 py-2 text-base shadow-xs transition-[color,box-shadow,border-color] duration-[var(--duration-fast)] ease-[var(--ease-out)] outline-none file:inline-flex file:h-8 file:border-0 file:bg-transparent file:text-sm file:font-medium disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-outer-spin-button]:m-0 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-inner-spin-button]:m-0", "focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]", "aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive", className)} {...props}/>);
}
export { Input };
