"use client";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { toast } from "sonner";
import { Loader2, Mail } from "lucide-react";
import { Button } from "@/app/Components/ui/button";
import { Input } from "@/app/Components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage, } from "@/app/Components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/app/Components/ui/select";
import { Separator } from "@/app/Components/ui/separator";

const PROVIDERS = [
    { value: "MAILEROO", label: "Maileroo" },
    { value: "BREVO", label: "Brevo" },
    { value: "SMTP", label: "SMTP" },
];

const formSchema = z.object({
    provider: z.enum(["MAILEROO", "BREVO", "SMTP"]),
    host: z.string().optional(),
    port: z.string().optional(),
    username: z.string().optional(),
    password: z.string().optional(),
    apiKey: z.string().optional(),
    fromEmail: z.string().email("Invalid email address"),
    fromName: z.string().min(1, "Sender name is required"),
}).superRefine((data, ctx) => {
    if (data.provider === "BREVO") {
        if (!data.apiKey) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "API key is required", path: ["apiKey"] });
    } else {
        if (!data.host) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Hostname is required", path: ["host"] });
        if (!data.port) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Port is required", path: ["port"] });
        if (!data.username) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Username is required", path: ["username"] });
        if (!data.password) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Password is required", path: ["password"] });
    }
});
export function SMTPSettings({ onDirtyStateChange }) {
    const [isLoading, setIsLoading] = useState(true);
    const [isSaving, setIsSaving] = useState(false);
    const [isTesting, setIsTesting] = useState(false);
    const [testEmail, setTestEmail] = useState("");
    const form = useForm({
        resolver: zodResolver(formSchema),
        defaultValues: {
            provider: "SMTP",
            host: "",
            port: "587",
            username: "",
            password: "",
            apiKey: "",
            fromEmail: "",
            fromName: "",
        },
    });
    const { isDirty } = form.formState;
    const provider = form.watch("provider");
    useEffect(() => {
        if (onDirtyStateChange) {
            onDirtyStateChange(isDirty);
        }
    }, [isDirty, onDirtyStateChange]);
    useEffect(() => {
        async function loadSettings() {
            try {
                const response = await fetch("/api/settings/smtp");
                if (response.ok) {
                    const data = await response.json();
                    form.reset({
                        provider: data.provider || "SMTP",
                        host: data.host || "",
                        port: String(data.port || "587"),
                        username: data.username || "",
                        password: data.password || "",
                        apiKey: data.apiKey || "",
                        fromEmail: data.fromEmail || "",
                        fromName: data.fromName || "",
                    });
                }
            }
            catch (error) {
                console.error("Failed to load settings:", error);
                toast.error("Failed to load settings");
            }
            finally {
                setIsLoading(false);
            }
        }
        loadSettings();
    }, []);
    async function onSubmit(values) {
        const isValid = await form.trigger();
        if (!isValid) {
            const errors = form.formState.errors;
            const firstError = Object.values(errors)[0]?.message;
            toast.error(firstError || "Please fill in all SMTP fields correctly");
            return;
        }
        setIsSaving(true);
        try {
            const response = await fetch("/api/settings/smtp", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(values),
            });
            if (!response.ok) {
                throw new Error("Failed to save settings");
            }
            const data = await response.json();
            form.reset({
                provider: data.provider || values.provider,
                host: data.host || values.host,
                port: String(data.port ?? values.port),
                username: data.username || values.username,
                password: data.password || values.password,
                apiKey: data.apiKey || values.apiKey,
                fromEmail: data.fromEmail || values.fromEmail,
                fromName: data.fromName || values.fromName,
            }); // Reset form with saved data to clear dirty state
            toast.success("SMTP settings saved successfully");
        }
        catch (error) {
            console.error("Error saving settings:", error);
            toast.error("Failed to save settings");
        }
        finally {
            setIsSaving(false);
        }
    }
    async function handleTestConnection() {
        if (!testEmail) {
            toast.error("Please enter a test email address");
            return;
        }
        const values = form.getValues();
        // Validate required fields manually or trigger form validation
        const isValid = await form.trigger();
        if (!isValid) {
            const errors = form.formState.errors;
            const firstError = Object.values(errors)[0]?.message;
            toast.error(firstError || "Please fill in all SMTP fields correctly");
            return;
        }
        setIsTesting(true);
        try {
            const response = await fetch("/api/settings/smtp/test", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ ...values, testEmail }),
            });
            const result = await response.json();
            if (!response.ok) {
                throw new Error(result.message || result.error || "Failed to send test email");
            }
            toast.success("Test email sent successfully!");
        }
        catch (error) {
            console.error("Test connection failed:", error);
            toast.error(`Testing failed: ${error.message}`);
        }
        finally {
            setIsTesting(false);
        }
    }
    if (isLoading) {
        return (<div className="flex items-center justify-center p-8">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground"/>
            </div>);
    }
    return (<Card>
            <CardHeader>
                <CardTitle>Email Provider</CardTitle>
                <CardDescription>
                    Choose how RentERP sends transactional emails, and configure that provider.
                </CardDescription>
            </CardHeader>
            <CardContent>
                <Form {...form}>
                    <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
                        <FormField control={form.control} name="provider" render={({ field }) => (<FormItem>
                                    <FormLabel>Provider</FormLabel>
                                    <Select onValueChange={field.onChange} value={field.value}>
                                        <FormControl>
                                            <SelectTrigger>
                                                <SelectValue placeholder="Select a provider" />
                                            </SelectTrigger>
                                        </FormControl>
                                        <SelectContent>
                                            {PROVIDERS.map((p) => (<SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>))}
                                        </SelectContent>
                                    </Select>
                                    <FormMessage />
                                </FormItem>)}/>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            {provider === "BREVO" ? (
                                <FormField control={form.control} name="apiKey" render={({ field }) => (<FormItem className="md:col-span-2">
                                            <FormLabel>Brevo API Key</FormLabel>
                                            <FormControl>
                                                <Input type="password" placeholder="xkeysib-..." {...field}/>
                                            </FormControl>
                                            <FormDescription>Found in your Brevo account under SMTP &amp; API → API Keys.</FormDescription>
                                            <FormMessage />
                                        </FormItem>)}/>
                            ) : (<>
                            <FormField control={form.control} name="host" render={({ field }) => (<FormItem>
                                        <FormLabel>{provider === "MAILEROO" ? "Maileroo Host" : "SMTP Host"}</FormLabel>
                                        <FormControl>
                                            <Input placeholder="smtp.example.com" {...field}/>
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>)}/>
                            <FormField control={form.control} name="port" render={({ field }) => (<FormItem>
                                        <FormLabel>Port</FormLabel>
                                        <FormControl>
                                            <Input placeholder="587" {...field}/>
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>)}/>
                            <FormField control={form.control} name="username" render={({ field }) => (<FormItem>
                                        <FormLabel>{provider === "MAILEROO" ? "Maileroo SMTP Username" : "Username"}</FormLabel>
                                        <FormControl>
                                            <Input placeholder="user@example.com" {...field}/>
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>)}/>


                            <FormField control={form.control} name="password" render={({ field }) => (<FormItem>
                                        <FormLabel>{provider === "MAILEROO" ? "Maileroo SMTP Password" : "Password"}</FormLabel>
                                        <FormControl>
                                            <Input type="password" placeholder="Enter SMTP password" {...field}/>
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>)}/>
                            </>)}
                            <FormField control={form.control} name="fromEmail" render={({ field }) => (<FormItem>
                                        <FormLabel>{provider === "BREVO" ? "System Sender Email" : "From Email"}</FormLabel>
                                        <FormControl>
                                            <Input placeholder="noreply@example.com" {...field}/>
                                        </FormControl>
                                        <FormDescription>
                                            {provider === "BREVO"
                                                ? "Used for system emails that have no logged-in sender — password reset, expiry reminders, etc. Invoices and timesheets are instead sent using the email address of whoever clicks Send."
                                                : `${provider === "MAILEROO" ? "Maileroo" : "This account"} only supports a single sender — all emails are sent from this address.`}
                                        </FormDescription>
                                        <FormMessage />
                                    </FormItem>)}/>
                            <FormField control={form.control} name="fromName" render={({ field }) => (<FormItem>
                                        <FormLabel>From Name</FormLabel>
                                        <FormControl>
                                            <Input placeholder="RentERP Notifications" {...field}/>
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>)}/>
                        </div>

                        <Separator />

                        <div className="space-y-4">
                            <h3 className="text-lg font-medium">Test Connection</h3>
                            <div className="flex gap-4 items-end">
                                <div className="grid w-full max-w-sm items-center gap-1.5">
                                    <FormLabel htmlFor="testEmail">Send Test Email To</FormLabel>
                                    <Input type="email" id="testEmail" placeholder="your-email@example.com" value={testEmail} onChange={(e) => setTestEmail(e.target.value)}/>
                                </div>
                                <Button type="button" variant="secondary" onClick={handleTestConnection} disabled={isTesting || !testEmail}>
                                    {isTesting ? (<>
                                            <Loader2 className="mr-2 h-4 w-4 animate-spin"/>
                                            Testing...
                                        </>) : (<>
                                            <Mail className="mr-2 h-4 w-4"/>
                                            Send Test Email
                                        </>)}
                                </Button>
                            </div>
                        </div>

                        <Separator />

                        <div className="flex justify-end gap-2">
                            <Button type="button" variant="outline" onClick={() => form.reset()} disabled={isSaving || !isDirty}>
                                Reset
                            </Button>
                            <Button type="submit" disabled={isSaving}>
                                {isSaving ? (<>
                                        <Loader2 className="mr-2 h-4 w-4 animate-spin"/>
                                        Saving...
                                    </>) : (isDirty ? "Save Changes" : "Saved")}
                            </Button>
                        </div>
                    </form>
                </Form>
            </CardContent>
        </Card>);
}
