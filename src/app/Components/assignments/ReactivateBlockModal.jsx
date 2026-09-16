"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { PlayCircle, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useRouter } from "next/navigation";

import { Button } from "@/app/Components/ui/button";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/app/Components/ui/dialog";
import {
    Form,
    FormControl,
    FormField,
    FormItem,
    FormLabel,
    FormMessage,
} from "@/app/Components/ui/form";
import { Input } from "@/app/Components/ui/input";
import { Switch } from "@/app/Components/ui/switch";
import { FormattedDatePicker } from "@/app/Components/ui/formatted-date-picker";

const formSchema = z.object({
    startDate: z.date({ required_error: "Start date is required." }),
    endDate: z.date({ required_error: "End date is required." }),
    enableAutoTimeLogs: z.boolean().default(true),
    quantity: z.coerce.number().min(1).optional(),
}).refine((data) => data.startDate <= data.endDate, {
    message: "Start date must be before end date.",
    path: ["endDate"],
});

export function ReactivateBlockModal({ assignmentId, blockId, blockType, quantity, assignmentStartDate, assignmentEndDate }) {
    const [open, setOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const router = useRouter();
    const isQtyBased = blockType === "MATERIAL" || blockType === "LABOUR";

    // The page's assignmentStartDate/assignmentEndDate props can be stale if the assignment
    // was edited (e.g. dates extended) without a fresh navigation to this page. Re-fetch the
    // current dates whenever the dialog opens so the allowed range always matches the DB.
    const { data: freshAssignment } = useQuery({
        queryKey: ["assignment-dates", assignmentId],
        queryFn: async () => {
            const res = await fetch(`/api/assignments/${assignmentId}`);
            if (!res.ok) throw new Error("Failed to load assignment");
            return res.json();
        },
        enabled: open,
        staleTime: 0,
    });

    const rangeStart = freshAssignment?.startDate ?? assignmentStartDate;
    const rangeEnd = freshAssignment?.endDate ?? assignmentEndDate;

    const form = useForm({
        resolver: zodResolver(formSchema),
        defaultValues: {
            startDate: new Date(),
            endDate: new Date(assignmentEndDate),
            enableAutoTimeLogs: true,
            quantity: quantity ?? 1,
        },
    });

    // Once the fresh assignment dates load, snap the default end date to the real (current) range
    useEffect(() => {
        if (freshAssignment) {
            form.setValue("endDate", new Date(freshAssignment.endDate));
        }
    }, [freshAssignment]);

    const handleOpenChange = (newOpen) => {
        setOpen(newOpen);
        if (!newOpen) form.reset();
    };

    const onSubmit = async (values) => {
        setLoading(true);
        try {
            const res = await fetch(`/api/assignments/${assignmentId}/blocks/${blockId}/reactivate`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    startDate: values.startDate.toISOString(),
                    endDate: values.endDate.toISOString(),
                    enableAutoTimeLogs: values.enableAutoTimeLogs,
                    ...(isQtyBased ? { quantity: values.quantity } : {}),
                }),
            });

            if (!res.ok) {
                const error = await res.json();
                throw new Error(error.message || "Failed to reactivate block");
            }

            toast.success("Block reactivated successfully");
            setOpen(false);
            router.refresh();
        } catch (error) {
            toast.error(error.message);
        } finally {
            setLoading(false);
        }
    };

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogTrigger asChild>
                <Button variant="outline" size="sm" className="text-green-600 border-green-200 dark:border-green-500/30 hover:bg-green-50 dark:hover:bg-green-500/15">
                    <PlayCircle className="mr-2 h-4 w-4" />
                    Reactivate
                </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-[425px]">
                <DialogHeader>
                    <DialogTitle>Reactivate Block</DialogTitle>
                    <DialogDescription>
                        This will check resource availability for the selected period before reactivating. If the resource is already booked elsewhere for these dates, reactivation will be blocked.
                    </DialogDescription>
                </DialogHeader>

                <Form {...form}>
                    <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4 pt-4">
                        <FormField
                            control={form.control}
                            name="startDate"
                            render={({ field }) => (
                                <FormItem className="flex flex-col">
                                    <FormLabel>Start Date</FormLabel>
                                    <FormControl>
                                        <FormattedDatePicker
                                            value={field.value}
                                            onChange={field.onChange}
                                            placeholder="Pick start date"
                                            minDate={new Date(rangeStart)}
                                            maxDate={new Date(rangeEnd)}
                                        />
                                    </FormControl>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />

                        <FormField
                            control={form.control}
                            name="endDate"
                            render={({ field }) => (
                                <FormItem className="flex flex-col">
                                    <FormLabel>End Date</FormLabel>
                                    <FormControl>
                                        <FormattedDatePicker
                                            value={field.value}
                                            onChange={field.onChange}
                                            placeholder="Pick end date"
                                            minDate={new Date(rangeStart)}
                                            maxDate={new Date(rangeEnd)}
                                        />
                                    </FormControl>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />

                        {isQtyBased && (
                            <FormField
                                control={form.control}
                                name="quantity"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Quantity</FormLabel>
                                        <FormControl>
                                            <Input type="number" min={1} {...field} />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                        )}

                        <FormField
                            control={form.control}
                            name="enableAutoTimeLogs"
                            render={({ field }) => (
                                <FormItem className="flex items-center justify-between rounded-lg border p-3">
                                    <FormLabel className="mb-0">Enable Auto Time Logs</FormLabel>
                                    <FormControl>
                                        <Switch checked={field.value} onCheckedChange={field.onChange} />
                                    </FormControl>
                                </FormItem>
                            )}
                        />

                        <DialogFooter className="pt-4">
                            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={loading}>
                                Cancel
                            </Button>
                            <Button type="submit" disabled={loading}>
                                {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                Reactivate
                            </Button>
                        </DialogFooter>
                    </form>
                </Form>
            </DialogContent>
        </Dialog>
    );
}
