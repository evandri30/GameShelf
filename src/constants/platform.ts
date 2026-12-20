import type { Platform } from '@/generated/prisma/browser'

export const PLATFORMS = ['PC', 'PLAYSTATION', 'XBOX', 'NINTENDO', 'MOBILE'] as const satisfies readonly Platform[]

export const PLATFORM_LABEL: Record<Platform, string> = {
    PC: 'PC',
    PLAYSTATION: 'PlayStation',
    XBOX: 'Xbox',
    NINTENDO: 'Nintendo',
    MOBILE: 'Mobile',
}
