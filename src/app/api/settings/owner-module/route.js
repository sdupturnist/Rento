import { NextResponse } from "next/server";
import { getSession } from "@/app/lib/auth";
import { isOwnerModuleEnabled } from "@/app/lib/owner-module";

// Whether owner management is switched on. Any signed-in user may read it: the sidebar and the vehicle / expense /
// maintenance forms use it to decide what to show.
export async function GET() {
    const session = await getSession();
    if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    return NextResponse.json({ enabled: await isOwnerModuleEnabled() });
}
