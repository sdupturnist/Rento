"use client";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/app/Components/ui/tooltip";

export function TimesheetCoverageRing({ coveredDays = 0, totalDays = 0, size = 16 }) {
    const pct = totalDays > 0 ? coveredDays / totalDays : 0;
    const strokeWidth = 2.5;
    const radius = (size - strokeWidth) / 2;
    const circumference = 2 * Math.PI * radius;
    const offset = circumference * (1 - pct);

    const colorClass = totalDays === 0
        ? "text-slate-300 dark:text-slate-700"
        : pct >= 1
            ? "text-green-600 dark:text-green-500"
            : "text-amber-500 dark:text-amber-400";

    const label = totalDays === 0
        ? "No time logs yet"
        : `${coveredDays} / ${totalDays} days timesheeted`;

    return (
        <TooltipProvider delayDuration={150}>
            <Tooltip>
                <TooltipTrigger asChild>
                    <svg
                        width={size}
                        height={size}
                        viewBox={`0 0 ${size} ${size}`}
                        className={`inline-block shrink-0 align-middle ${colorClass}`}
                        aria-label={label}
                    >
                        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth={strokeWidth} />
                        {pct > 0 && (
                            <circle
                                cx={size / 2}
                                cy={size / 2}
                                r={radius}
                                fill="none"
                                stroke="currentColor"
                                strokeWidth={strokeWidth}
                                strokeDasharray={circumference}
                                strokeDashoffset={offset}
                                strokeLinecap="round"
                                transform={`rotate(-90 ${size / 2} ${size / 2})`}
                            />
                        )}
                    </svg>
                </TooltipTrigger>
                <TooltipContent>{label}</TooltipContent>
            </Tooltip>
        </TooltipProvider>
    );
}
