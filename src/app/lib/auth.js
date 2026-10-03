import { cookies } from "next/headers";
export { signToken, verifyToken } from "@/app/lib/jwt";
import { signToken, verifyToken } from "@/app/lib/jwt";
import { validateApiKey } from "@/app/lib/api-auth";
import { resolveSessionUser } from "@/app/lib/session-validity";
export { ROLES, PERMISSIONS, hasPermission } from "@/app/lib/permissions";

export async function setSession(payload) {
    const token = await signToken(payload);
    const cookieStore = await cookies();
    cookieStore.set("session", token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        expires: new Date(Date.now() + 24 * 60 * 60 * 1000),
        path: "/",
        sameSite: "strict",
    });
}

export async function clearSession() {
    const cookieStore = await cookies();
    cookieStore.delete("session");
}

export async function getSession() {
    try {
        const { headers } = await import("next/headers");
        const headerList = await headers();
        const apiKey = headerList.get("x-api-key");
        if (apiKey) {
            const apiSession = await validateApiKey({ headers: headerList });
            if (apiSession) return apiSession;
        }
    } catch (e) {
        // headers() may fail in some contexts
    }

    const cookieStore = await cookies();
    const sessionToken = cookieStore.get("session")?.value;
    if (!sessionToken) return null;

    const session = await verifyToken(sessionToken);
    if (!session) return null;

    // Reject special-purpose tokens (e.g. password-reset) minted with the same
    // JWT_SECRET from being used as a normal login session.
    if (session.type) return null;

    // Revocation: a deactivated/suspended/deleted user loses access within the cache TTL instead
    // of at JWT expiry, and a changed role takes effect without waiting for a re-login. Fails
    // open (token trusted as issued) if the lookup errors - see session-validity.js.
    if (session.userId) {
        const state = await resolveSessionUser(session.userId);
        if (state?.revoked) return null;
        if (state && state.roleId !== undefined && Number(state.roleId) !== Number(session.roleId)) {
            return { ...session, roleId: state.roleId };
        }
    }

    return session;
}

export async function verifySession() {
    const session = await getSession();
    if (!session || !session.role) return null;
    return session;
}
