"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/app/Components/ui/button";
import { Send } from "lucide-react";
import { toast } from "sonner";

export function QuoteSendButton({ quoteId }) {
    const [pending, startTransition] = useTransition();
    const router = useRouter();
    const handleSend = () => {
        startTransition(async () => {
            try {
                const res = await fetch(`/api/quotes/${quoteId}/send`, { method: "POST" });
                if (!res.ok) {
                    const err = await res.json().catch(() => ({}));
                    throw new Error(err.message || "Failed to send quote");
                }
                toast.success("Quote emailed");
                router.refresh();
            } catch (err) {
                toast.error(err.message || "Failed to send quote");
            }
        });
    };
    return (<Button variant="outline" size="sm" onClick={handleSend} disabled={pending}>
            <Send className={`mr-2 h-4 w-4 ${pending ? "animate-pulse" : ""}`}/>
            {pending ? "Sending..." : "Send Email"}
        </Button>);
}
