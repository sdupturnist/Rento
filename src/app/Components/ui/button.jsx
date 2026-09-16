import * as React from "react";
import { cva } from "class-variance-authority";
import { Slot } from "radix-ui";
import { cn } from "@/app/lib/utils";
const buttonVariants = cva("inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium tracking-tight transition-[color,background-color,border-color,box-shadow] duration-[var(--duration-fast)] ease-[var(--ease-out)] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive active:scale-[0.98]", {
    variants: {
        variant: {
            default: "bg-primary text-primary-foreground shadow-xs hover:bg-primary/90",
            destructive: "bg-destructive text-destructive-foreground shadow-xs hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40",
            outline: "border border-input bg-background text-foreground shadow-xs hover:bg-accent hover:text-accent-foreground hover:border-accent",
            secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/70",
            ghost: "hover:bg-accent hover:text-accent-foreground text-foreground/80",
            link: "text-primary underline-offset-4 hover:underline font-medium",
        },
        size: {
            default: "h-10 px-4 py-2 has-[>svg]:px-3.5",
            xs: "h-7 gap-1 rounded-md px-2.5 text-xs has-[>svg]:px-2 [&_svg:not([class*='size-'])]:size-3",
            sm: "h-9 rounded-md gap-1.5 px-3.5 has-[>svg]:px-3",
            lg: "h-11 rounded-lg px-6 has-[>svg]:px-5 text-base",
            icon: "size-10",
            "icon-xs": "size-7 rounded-md [&_svg:not([class*='size-'])]:size-3",
            "icon-sm": "size-9",
            "icon-lg": "size-12",
        },
    },
    defaultVariants: {
        variant: "default",
        size: "default",
    },
});
function Button({ className, variant = "default", size = "default", asChild = false, ...props }) {
    const Comp = asChild ? Slot.Root : "button";
    return (<Comp data-slot="button" data-variant={variant} data-size={size} className={cn(buttonVariants({ variant, size, className }))} {...props}/>);
}
export { Button, buttonVariants };
