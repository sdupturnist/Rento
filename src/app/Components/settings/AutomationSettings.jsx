"use client";
import { useState, useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel } from "@/app/Components/ui/form";
import { Switch } from "@/app/Components/ui/switch";
import { Button } from "@/app/Components/ui/button";
import { toast } from "sonner";
import { Loader2, Zap } from "lucide-react";
import { Input } from "@/app/Components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/app/Components/ui/select";

// Same full notification_settings shape as NotificationSettings.jsx — both
// tabs POST to the same /api/settings/notifications endpoint, which requires
// the complete object, so fields this tab doesn't render still round-trip
// through defaultValues/reset unchanged rather than being reset to defaults.
const notificationSettingsSchema = z.object({
    sendInvoiceToCustomer: z.coerce.boolean().optional(),
    attachTimesheetWithInvoice: z.coerce.boolean().optional(),
    enableExpiryNotifications: z.coerce.boolean().optional(),
    vehicleExpiryThresholds: z.array(z.coerce.number()).optional(),
    operatorExpiryThresholds: z.array(z.coerce.number()).optional(),
    enableExpiryEmailReminders: z.coerce.boolean().optional(),
    expiryReminderRecipients: z.array(z.string().email("Invalid email format").min(1, "Email cannot be empty")).optional(),
    expiryReminderFrequency: z.string().optional(),
    expiryReminderSendTime: z.string().optional(),
    enableMaintenanceReminders: z.coerce.boolean().optional(),
    maintenanceReminderThresholds: z.array(z.coerce.number()).optional(),
});

export function AutomationSettings({ onDirtyStateChange }) {
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const form = useForm({
        resolver: zodResolver(notificationSettingsSchema),
        defaultValues: {
            sendInvoiceToCustomer: false,
            attachTimesheetWithInvoice: false,
            enableExpiryNotifications: true,
            vehicleExpiryThresholds: [7, 14, 30],
            operatorExpiryThresholds: [7, 14, 30],
            enableExpiryEmailReminders: false,
            expiryReminderRecipients: [],
            expiryReminderFrequency: "DAILY",
            expiryReminderSendTime: "08:00",
            enableMaintenanceReminders: true,
            maintenanceReminderThresholds: [7, 14, 30],
        },
    });
    const { isDirty } = form.formState;
    const enableExpiryEmailReminders = form.watch("enableExpiryEmailReminders");
    useEffect(() => {
        if (onDirtyStateChange)
            onDirtyStateChange(isDirty);
    }, [isDirty, onDirtyStateChange]);
    useEffect(() => {
        fetch("/api/settings/notifications")
            .then((res) => res.json())
            .then((data) => {
                const safeData = {
                    ...data,
                    vehicleExpiryThresholds: Array.isArray(data.vehicleExpiryThresholds) ? data.vehicleExpiryThresholds : [7, 14, 30],
                    operatorExpiryThresholds: Array.isArray(data.operatorExpiryThresholds) ? data.operatorExpiryThresholds : [7, 14, 30],
                    enableExpiryEmailReminders: data.enableExpiryEmailReminders || false,
                    expiryReminderRecipients: Array.isArray(data.expiryReminderRecipients) ? data.expiryReminderRecipients : [],
                    expiryReminderFrequency: data.expiryReminderFrequency || "DAILY",
                    expiryReminderSendTime: data.expiryReminderSendTime || "08:00",
                    enableMaintenanceReminders: data.enableMaintenanceReminders ?? true,
                    maintenanceReminderThresholds: Array.isArray(data.maintenanceReminderThresholds) ? data.maintenanceReminderThresholds : [7, 14, 30],
                };
                form.reset(safeData);
                setLoading(false);
            })
            .catch((err) => {
                console.error(err);
                toast.error("Failed to load automation settings");
                setLoading(false);
            });
    }, [form]);
    async function onSubmit(values) {
        setSaving(true);
        try {
            const res = await fetch("/api/settings/notifications", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(values),
            });
            if (!res.ok)
                throw new Error("Failed to save");
            const data = await res.json();
            form.reset(data);
            toast.success("Automation settings saved successfully");
        }
        catch (error) {
            console.error(error);
            toast.error("Failed to save settings");
        }
        finally {
            setSaving(false);
        }
    }
    if (loading) {
        return (<div className="flex justify-center p-8">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>);
    }
    return (<Card>
        <CardHeader>
            <CardTitle className="flex items-center gap-2">
                <Zap className="h-5 w-5" />
                Automation
            </CardTitle>
            <CardDescription>
                Control automated email notifications for system events.
            </CardDescription>
        </CardHeader>
        <CardContent>
            <Form {...form}>
                <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
                    <div className="space-y-4">
                        <FormField control={form.control} name="sendInvoiceToCustomer" render={({ field }) => (<FormItem className="flex flex-row items-center justify-between rounded-lg border p-4">
                            <div className="space-y-0.5">
                                <FormLabel className="text-base">
                                    Send Invoice to Customer
                                </FormLabel>
                                <FormDescription>
                                    Automatically email invoice to customer when created.
                                </FormDescription>
                            </div>
                            <FormControl>
                                <Switch checked={field.value} onCheckedChange={field.onChange} />
                            </FormControl>
                        </FormItem>)} />
                        <FormField control={form.control} name="attachTimesheetWithInvoice" render={({ field }) => (<FormItem className="flex flex-row items-center justify-between rounded-lg border p-4">
                            <div className="space-y-0.5">
                                <FormLabel className="text-base">
                                    Attach Timesheet PDF with Invoice
                                </FormLabel>
                                <FormDescription>
                                    Include the generated Timesheet PDF alongside the Invoice email.
                                </FormDescription>
                            </div>
                            <FormControl>
                                <Switch checked={field.value} onCheckedChange={field.onChange} />
                            </FormControl>
                        </FormItem>)} />
                    </div>

                    <div className="space-y-4 pt-4 border-t">
                        <div className="mb-4">
                            <h3 className="text-lg font-medium tracking-tight">Automated Email Reminders</h3>
                            <p className="text-sm text-muted-foreground">Automatically send periodic emails summarizing upcoming expiries.</p>
                        </div>
                        <FormField control={form.control} name="enableExpiryEmailReminders" render={({ field }) => (
                            <FormItem className="flex flex-row items-center justify-between rounded-lg border p-4 shadow-sm bg-slate-50/50 dark:bg-slate-900/10">
                                <div className="space-y-0.5">
                                    <FormLabel className="text-base">Enable Expiry Email Reminders</FormLabel>
                                    <FormDescription>Automatically email the configured recipients about upcoming and expired items.</FormDescription>
                                </div>
                                <FormControl>
                                    <Switch checked={field.value} onCheckedChange={field.onChange} />
                                </FormControl>
                            </FormItem>
                        )} />

                        {enableExpiryEmailReminders && (
                            <div className="grid gap-6 p-6 border rounded-lg bg-slate-50/30 dark:bg-slate-900/30 transition-all">
                                <FormField control={form.control} name="expiryReminderRecipients" render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Recipients (Comma separated)</FormLabel>
                                        <FormControl>
                                            <Input
                                                placeholder="admin@example.com, manager@example.com"
                                                value={Array.isArray(field.value) ? field.value.join(", ") : ""}
                                                onChange={(e) => {
                                                    const arr = e.target.value.split(",").map(val => val.trim()).filter(Boolean);
                                                    field.onChange(arr);
                                                }}
                                            />
                                        </FormControl>
                                        <FormDescription>The email addresses that will receive the summary.</FormDescription>
                                    </FormItem>
                                )} />

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                    <FormField control={form.control} name="expiryReminderFrequency" render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>Frequency</FormLabel>
                                            <Select onValueChange={field.onChange} defaultValue={field.value}>
                                                <FormControl>
                                                    <SelectTrigger>
                                                        <SelectValue placeholder="Select a frequency" />
                                                    </SelectTrigger>
                                                </FormControl>
                                                <SelectContent>
                                                    <SelectItem value="DAILY">Daily</SelectItem>
                                                    <SelectItem value="WEEKLY">Weekly (Mondays)</SelectItem>
                                                </SelectContent>
                                            </Select>
                                            <FormDescription>How often to send the reminder email.</FormDescription>
                                        </FormItem>
                                    )} />

                                    <FormField control={form.control} name="expiryReminderSendTime" render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>Send Time</FormLabel>
                                            <FormControl>
                                                <Input type="time" {...field} />
                                            </FormControl>
                                            <FormDescription>Local time when the email should be sent.</FormDescription>
                                        </FormItem>
                                    )} />
                                </div>
                            </div>
                        )}
                    </div>

                    <div className="flex justify-end pt-4">
                        <Button type="submit" disabled={saving} size="lg">
                            {saving ? (<>
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                Saving...
                            </>) : (isDirty ? "Save Changes" : "Saved")}
                        </Button>
                    </div>
                </form>
            </Form>
        </CardContent>
    </Card>);
}
