import { auth } from "@/auth"

// The signed-in user's id, or null. For Server Actions; Server Components use getSession() from @/auth.
// Kept out of the 'use server' files: every export there becomes a public endpoint.
export async function requireUserId() {
    return (await auth())?.user?.id ?? null
}
