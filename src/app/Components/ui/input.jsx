import * as React from "react";
import { cn } from "@/app/lib/utils";
function Input({ className, type, ...props }) {
    return (<input type={type} data-slot="input" className={cn("file:text-foreground placeholder:text-muted-foreground/50 selection:bg-primary selection:text-primary-foreground dark:bg-input/40 border-input h-10 w-full min-w-0 rounded-xl border bg-white/70 dark:bg-transparent px-3.5 py-2 text-base shadow-[0_8px_24px_-18px_rgba(15,23,42,0.4)] transition-[color,box-shadow,border] outline-none file:inline-flex file:h-8 file:border-0 file:bg-transparent file:text-sm file:font-medium disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm backdrop-blur", "focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]", "aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive", className)} {...props}/>);
}
export { Input };
