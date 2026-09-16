"use client";
import { Card, CardContent, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/Components/ui/table";
import { Badge } from "@/app/Components/ui/badge";
import { Button } from "@/app/Components/ui/button";
import Link from "next/link";
import { Wrench, ArrowRight } from "lucide-react";
import { format } from "date-fns";
import { useAppStore } from "@/app/lib/store/useAppStore";

function DaysDueBadge({ daysLeft }) {
    if (daysLeft < 0) return <Badge className="bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 border-0 font-semibold">{Math.abs(daysLeft)}d overdue</Badge>;
    if (daysLeft === 0) return <Badge className="bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 border-0">Today</Badge>;
    if (daysLeft <= 7) return <Badge className="bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 border-0 font-semibold">{daysLeft}d left</Badge>;
    if (daysLeft <= 14) return <Badge className="bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 border-0">{daysLeft}d left</Badge>;
    return <Badge variant="outline" className="text-muted-foreground border-input">{daysLeft}d left</Badge>;
}

export function UpcomingMaintenanceCard() {
    const { expiry } = useAppStore();
    const group = expiry?.groups?.find((g) => g.id === "maintenance-upcoming");
    const data = group?.items || [];

    if (data.length === 0) return null;

    return (
        <Card className="animate-slide-up-fade shadow-xs w-full min-w-0 overflow-hidden">
            <CardHeader className="flex flex-col gap-2 border-b border-border pb-4 overflow-hidden">
                <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-base sm:text-lg font-bold text-foreground flex items-center gap-2">
                        <Wrench className="h-5 w-5 text-orange-500 shrink-0" />
                        Upcoming Maintenance
                    </CardTitle>
                </div>
                <Badge className="self-start bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400 border-0">
                    {data.length} {data.length === 1 ? "Vehicle" : "Vehicles"}
                </Badge>
            </CardHeader>
            <CardContent className="p-0">
                {/* Mobile card list */}
                <div className="block md:hidden divide-y divide-border">
                    {data.map((item) => (
                        <div key={item.id} className="p-4 space-y-2 hover:bg-muted/50 transition-colors">
                            <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                    <p className="font-semibold text-sm text-foreground truncate">{item.code}</p>
                                    <p className="text-xs text-muted-foreground truncate">{item.name}</p>
                                </div>
                                <DaysDueBadge daysLeft={item.daysLeft} />
                            </div>
                            <div className="flex items-center justify-between gap-2">
                                <p className="text-xs text-muted-foreground">Due {format(new Date(item.expiry), "dd MMM yyyy")}</p>
                                <Link href={item.href} className="flex items-center gap-0.5 text-xs font-medium text-primary hover:underline shrink-0">
                                    Schedule<ArrowRight className="h-3 w-3" />
                                </Link>
                            </div>
                        </div>
                    ))}
                </div>

                {/* Desktop table */}
                <div className="hidden md:block overflow-x-auto">
                    <Table>
                        <TableHeader className="bg-muted/40">
                            <TableRow className="border-b border-border hover:bg-transparent">
                                <TableHead className="font-semibold text-muted-foreground">Vehicle</TableHead>
                                <TableHead className="font-semibold text-muted-foreground">Maintenance Type</TableHead>
                                <TableHead className="font-semibold text-muted-foreground">Next Due</TableHead>
                                <TableHead className="text-right font-semibold text-muted-foreground">Remaining</TableHead>
                                <TableHead className="text-right font-semibold text-muted-foreground"></TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {data.map((item) => (
                                <TableRow key={item.id} className="border-b border-border hover:bg-muted/50 transition-colors">
                                    <TableCell className="font-semibold text-foreground">{item.code}</TableCell>
                                    <TableCell className="text-muted-foreground text-sm">{item.name}</TableCell>
                                    <TableCell className="text-sm text-muted-foreground">{format(new Date(item.expiry), "dd MMM yyyy")}</TableCell>
                                    <TableCell className="text-right"><DaysDueBadge daysLeft={item.daysLeft} /></TableCell>
                                    <TableCell className="text-right">
                                        <Button size="xs" variant="ghost" asChild className="h-7 text-xs px-2 rounded-lg text-muted-foreground hover:text-foreground">
                                            <Link href={item.href} className="flex items-center gap-0.5">
                                                Schedule<ArrowRight className="h-3 w-3" />
                                            </Link>
                                        </Button>
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                </div>
            </CardContent>
        </Card>
    );
}
