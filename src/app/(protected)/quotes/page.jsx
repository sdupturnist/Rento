'use client';
import { QuoteList } from "@/app/Components/quotes/QuoteList";
import { Button } from "@/app/Components/ui/button";
import { Plus } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/app/Components/ui/page-header";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
import { Forbidden } from "@/app/Components/common/Forbidden";

export default function QuotesPage() {
    const { loading, can } = usePermissions();
    if (loading) return null;
    const canView = can("Quotes", "View");
    const canAdd = can("Quotes", "Add") || can("Quotes", "Edit");
    if (!canView) {
        return <Forbidden module="quotes" action="view" />;
    }
    return (<div className="flex-1 space-y-4 pt-6">
            <PageHeader title="Quotes" description="Create and manage price quotations for customers.">
                {canAdd && (<Button asChild>
                        <Link href="/quotes/new">
                            <Plus className="mr-2 h-4 w-4"/> Create Quote
                        </Link>
                    </Button>)}
            </PageHeader>

            <QuoteList />
        </div>);
}
