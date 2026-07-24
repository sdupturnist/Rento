import { NextResponse } from "next/server";
import { verifyToken } from "@/app/lib/jwt";

const publicRoutes = [
    "/login",
    "/forgot",
    "/reset-password",
    "/api/auth/login",
    "/api/auth/logout",
    "/api/auth/forgot",
    "/api/auth/reset",
];

export async function proxy(request) {
    const url = request.nextUrl;
    const path = url.pathname;

    // Allow static files and Next.js internals. Excluded from /api so that an id segment
    // containing a literal "." (e.g. "/api/vehicles/12.0") can't bypass the auth/password-change
    // checks below by masquerading as a static asset request.
    if (
        path.startsWith("/_next") ||
        path.startsWith("/static") ||
        (!path.startsWith("/api") && path.includes("."))
    ) {
        return NextResponse.next();
    }

    // Allow all API routes to pass through unauthenticated (each route handles its own auth),
    // but block writes from a user who is required to change their password first — the
    // frontend blocking modal is UI-only and does not stop direct API calls.
    if (path.startsWith("/api")) {
        const forcePasswordChangeApiAllowlist = [
            "/api/profile/password",
            "/api/auth/logout",
        ];
        if (request.method !== "GET" && !forcePasswordChangeApiAllowlist.includes(path)) {
            const apiToken = request.cookies.get("session")?.value;
            const apiVerifiedToken = apiToken ? await verifyToken(apiToken) : null;
            if (apiVerifiedToken?.forcePasswordChange) {
                return NextResponse.json(
                    { message: "You must change your password before performing this action." },
                    { status: 403 }
                );
            }
        }
        return NextResponse.next();
    }

    const isPublicRoute = publicRoutes.some(route => path === route || path.startsWith(route));

    const token = request.cookies.get("session")?.value;
    const verifiedToken = token ? await verifyToken(token) : null;
    const isAuthenticated = !!verifiedToken;

    if (!isAuthenticated && !isPublicRoute) {
        return NextResponse.redirect(new URL("/login", request.url));
    }

    if (isAuthenticated && path === "/login") {
        const target = verifiedToken?.forcePasswordChange
            ? "/profile?passwordChange=required"
            : "/";
        return NextResponse.redirect(new URL(target, request.url));
    }

    if (
        isAuthenticated &&
        verifiedToken?.forcePasswordChange &&
        !isPublicRoute &&
        path !== "/profile"
    ) {
        return NextResponse.redirect(new URL("/profile?passwordChange=required", request.url));
    }

    return NextResponse.next();
}

export const config = {
    matcher: ["/((?!_next/static|_next/image).*)"],
};
