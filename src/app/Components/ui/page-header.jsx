import { cn } from "@/app/lib/utils";
export function PageHeader({ title, description, children, className }) {
    return (
        <div className={cn("animate-slide-header flex flex-col gap-3 mb-6 sm:flex-row sm:items-center sm:justify-between", className)}>
            <div className="min-w-0">
                <h1 className="text-2xl md:text-3xl font-bold tracking-tight break-words">{title}</h1>
                {description && (
                    <p className="text-muted-foreground mt-1 text-sm md:text-base">{description}</p>
                )}
            </div>
            {children && (
                <div className="flex items-center gap-2 flex-wrap shrink-0">
                    {children}
                </div>
            )}
        </div>
    );
}

