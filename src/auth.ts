import { cache } from "react";
import { connection } from "next/server";
import NextAuth, { CredentialsSignin } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { prisma } from "@/lib/prisma";
import bcrypt from "bcryptjs";
import { LoginSchema } from "@/schemas/auth.schema"
import { clientIp, rateLimit, resetRateLimit } from "@/lib/rate-limit"
import { isSessionCurrent } from "@/services/user.service"

// signIn() on the client receives this as result.code
class RateLimited extends CredentialsSignin {
    code = "rate_limited"
}

const LOGIN_WINDOW_MS = 15 * 60 * 1000

export const { handlers, auth } = NextAuth({
    providers: [
        CredentialsProvider({
            name: "Credentials",
            credentials: {
                email: { label: "Email", type: "email" },
                password: { label: "Password", type: "password" },
            },
            async authorize(credentials, request) {
                const result = LoginSchema.safeParse(credentials)

                if (!result.success) {
                    return null
                }

                const { password } = result.data
                const email = result.data.email.trim().toLowerCase()
                const ip = clientIp(request.headers)
                // per account *and* network, so a stranger's wrong guesses can't lock the owner out
                const emailKey = `login:email:${email}:${ip}`

                // slow down password guessing: 20 tries per network and 5 per account every 15 minutes
                const [byIp, byEmail] = await Promise.all([
                    rateLimit(`login:ip:${ip}`, 20, LOGIN_WINDOW_MS),
                    rateLimit(emailKey, 5, LOGIN_WINDOW_MS),
                ])
                if (!byIp.ok || !byEmail.ok) throw new RateLimited()

                try {
                    // case-insensitive, so "Me@x.com" and "me@x.com" are the same account
                    const user = await prisma.user.findFirst({
                        where: { email: { equals: email, mode: "insensitive" } },
                    });

                    if (!user || !user.password) return null;

                    const isPasswordValid = await bcrypt.compare(
                        password,
                        user.password
                    );

                    if (!isPasswordValid) return null;

                    // a successful login clears the account's failed attempts
                    await resetRateLimit(emailKey)

                    return {
                        id: user.id,
                        email: user.email,
                        name: user.name,
                        tokenVersion: user.tokenVersion,
                    };
                } catch (error) {
                    console.error("Auth error:", error);
                    return null;
                }
            },
        }),
    ],
    session: { strategy: "jwt" },
    // Auth.js only trusts the request host automatically on Vercel; anywhere else (next start, Docker,
    // a VPS) every auth request fails with UntrustedHost without this or AUTH_TRUST_HOST=true
    trustHost: true,
    pages: { signIn: "/auth" },
    callbacks: {
        async jwt({ token, user }) {
            if (user) {
                token.id = user.id
                token.v = (user as { tokenVersion?: number }).tokenVersion ?? 0
                return token
            }
            // every later request: drop sessions from before a password change or of a deleted account.
            // Sessions issued before tokenVersion existed carry no `v` and count as version 0.
            try {
                return (await isSessionCurrent(token.id as string, (token.v as number | undefined) ?? 0)) ? token : null
            } catch (error) {
                // a database hiccup must not sign everyone out
                console.error("Session check failed:", error)
                return token
            }
        },
        async session({ session, token }) {
            if (session.user) {
                session.user.id = token.id as string
            }
            return session
        }
    }
});

// auth() touches crypto and the clock before it reads the session cookie, which Cache Components
// rejects during prerendering. connection() marks the caller as request-time first.
// Use this in Server Components; route handlers and Server Actions can call auth() directly.
// cache(): the navbar, mobile tab bar and page share one session lookup per request.
export const getSession = cache(async () => {
    await connection()
    return auth()
})
