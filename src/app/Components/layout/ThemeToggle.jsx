"use client";
import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { Button } from "@/app/Components/ui/button";

/**
 * Toggles the `dark`/`light` class on <html> and persists the choice in a
 * `theme` cookie so the root layout can render the correct class server-side
 * on the next request — the class lives in the SSR'd vdom, so it survives
 * any client-side re-render instead of being a DOM-only mutation that a
 * hydration mismatch elsewhere in the tree could wipe out.
 */
export function ThemeToggle() {
    const [isDark, setIsDark] = useState(false);
    const [mounted, setMounted] = useState(false);

    useEffect(() => {
        setMounted(true);
        setIsDark(document.documentElement.classList.contains("dark"));
    }, []);

    const toggle = () => {
        const next = !isDark;
        setIsDark(next);
        document.documentElement.classList.toggle("dark", next);
        document.documentElement.classList.toggle("light", !next);
        document.cookie = `theme=${next ? "dark" : "light"};path=/;max-age=31536000;samesite=lax`;
    };

    if (!mounted) {
        return <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full" disabled aria-hidden="true" />;
    }

    return (
        <Button variant="ghost" size="icon" onClick={toggle} className="h-9 w-9 rounded-full" title={isDark ? "Switch to light mode" : "Switch to dark mode"}>
            {isDark ? (
                <Sun className="h-5 w-5 text-muted-foreground hover:text-primary transition-colors duration-150" />
            ) : (
                <Moon className="h-5 w-5 text-muted-foreground hover:text-primary transition-colors duration-150" />
            )}
            <span className="sr-only">Toggle theme</span>
        </Button>
    );
}
