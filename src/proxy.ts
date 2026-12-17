import { getToken } from "next-auth/jwt";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

export async function proxy(req: NextRequest) {
    const secret = process.env.AUTH_SECRET
    // On HTTPS Auth.js names the cookie "__Secure-authjs.session-token"; getToken only looks for
    // the plain name unless told otherwise, so check both
    const token = (await getToken({ req, secret, secureCookie: true })) ?? (await getToken({ req, secret }))
    const { pathname } = req.nextUrl

    // signed in: skip the landing page
    if (token && pathname === "/") {
        return NextResponse.redirect(new URL("/games", req.url))
    }

    // signed out: private pages go to the landing page. Shared stats links and single game pages stay open,
    // so the games on a public profile can be clicked
    if (!token && (pathname === "/games" || pathname.startsWith("/shelf") || pathname.startsWith("/profile") || (pathname.startsWith("/dashboard") && !pathname.startsWith("/dashboard/share")))) {
        return NextResponse.redirect(new URL("/", req.url))
    }

    return NextResponse.next()
}

export const config = {
    matcher: ["/", "/games/:path*", "/shelf/:path*", "/profile/:path*", "/dashboard/:path*"],
};