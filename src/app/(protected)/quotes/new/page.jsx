import { QuoteForm } from "@/app/Components/quotes/QuoteForm";
import { PageHeader } from "@/app/Components/ui/page-header";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { Forbidden } from "@/app/Components/common/Forbidden";

export default async function NewQuotePage() {
    const session = await getSession();
    const canAdd = session ? await verifySessionPermission(session, "Quotes", "Add") : false;
    if (!canAdd) {
        return <Forbidden module="quotes" action="create" />;
    }

    return (<div className="flex-1 space-y-4 pt-6">
            <PageHeader title="Create New Quote" description="Build a priced quotation for a customer."/>
            <div className="max-w-5xl mx-auto">
                <QuoteForm />
            </div>
        </div>);
}
