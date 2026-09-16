"use client";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/app/Components/ui/card";
import { cn } from "@/app/lib/utils";
export function OverviewPage({ title, description, actions, children, }) {
    return (<div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0 flex-1">
          <div className="text-2xl font-bold tracking-tight break-words">{title}</div>
          {description && <p className="text-muted-foreground break-words text-sm mt-1">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2 shrink-0">{actions}</div>}
      </div>
      {children}
    </div>);
}

export function OverviewSection({ title, description, children, className, }) {
    return (<Card className={className}>
      <CardHeader className="pb-3">
        <CardTitle className="text-base font-semibold">{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>);
}
export function InfoGrid({ children, cols = 2 }) {
    const gridClass = cols === 3 ? "md:grid-cols-2 lg:grid-cols-3" : cols === 2 ? "md:grid-cols-2" : "";
    return <div className={cn("grid gap-x-6 gap-y-3 items-start", gridClass)}>{children}</div>;
}
export function InfoField({ label, value, muted, }) {
    if (value === undefined || value === null || value === "")
        return null;
    return (<div className="min-w-0 border-b border-border pb-2.5">
      <div className="text-[11px] font-semibold text-muted-foreground/80 uppercase tracking-wide">{label}</div>
      <div className={cn("text-sm font-semibold text-foreground mt-1 break-words", muted && "text-muted-foreground")}>{value}</div>
    </div>);
}
export function SectionGrid({ children }) {
    return <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3 items-start">{children}</div>;
}
export function FileList({ files }) {
    if (!files || files.length === 0)
        return <div className="text-center py-6 text-muted-foreground text-sm">No documents attached.</div>;
    return (<div className="rounded-xl border border-border divide-y divide-border overflow-hidden">
      {files.map((f, idx) => (<div key={f.id ?? idx} className="flex items-center justify-between p-4 hover:bg-muted/40 transition-colors duration-150">
          <div className="min-w-0">
            <p className="font-medium text-sm text-foreground truncate">{f.name}</p>
            {f.expiryDate && (<p className="text-xs text-muted-foreground mt-0.5">Expires: {new Date(f.expiryDate).toLocaleDateString()}</p>)}
          </div>
          <a className="text-sm font-medium text-primary hover:underline shrink-0 ml-3" href={f.url} target="_blank" rel="noopener noreferrer">
            View
          </a>
        </div>))}
    </div>);
}
