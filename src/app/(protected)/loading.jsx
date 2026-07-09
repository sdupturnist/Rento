export default function Loading() {
    return (
        <div className="space-y-8">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-2">
                    <div className="h-7 w-48 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
                    <div className="h-4 w-72 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
                </div>
                <div className="h-9 w-32 rounded-2xl bg-slate-100 dark:bg-slate-800 animate-pulse" />
            </div>
            <div className="space-y-3">
                {[...Array(6)].map((_, idx) => (
                    <div key={idx} className="h-14 rounded-2xl bg-slate-100 dark:bg-slate-800 animate-pulse" />
                ))}
            </div>
        </div>
    );
}
