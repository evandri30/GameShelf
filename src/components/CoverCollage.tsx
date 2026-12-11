import Image from "next/image"
import { gotyWinners } from "@/constants/gotywinner"
import { getCroppedImageUrl } from "@/utils/image"

type CoverCollageProps = {
    className?: string
    // columns of covers; the wall is tilted so it reads as a backdrop, not a gallery
    columns?: number
    // only where the wall is above the fold (the auth page); the landing CTA sits at the bottom
    eager?: boolean
}

// Decorative wall of GOTY cover art used behind the landing hero and beside the auth form
export default function CoverCollage({ className = "", columns = 4, eager = false }: CoverCollageProps) {
    const covers = gotyWinners.filter((g) => g.background_image)
    const cols = Array.from({ length: columns }, (_, c) => covers.filter((_, i) => i % columns === c))

    return (
        <div aria-hidden className={`pointer-events-none overflow-hidden ${className}`}>
            <div className="flex h-full -rotate-6 scale-125 gap-3">
                {cols.map((col, c) => (
                    <div key={c} className={`flex flex-1 flex-col gap-3 ${c % 2 ? "translate-y-16" : ""}`}>
                        {[...col, ...col].map((game, i) => (
                            <div key={`${game.id}-${i}`} className="relative aspect-4/3 overflow-hidden rounded-md border border-line">
                                <Image
                                    src={getCroppedImageUrl(game.background_image, 420)}
                                    alt=""
                                    fill
                                    sizes="(max-width: 768px) 50vw, 25vw"
                                    // decorative: when above the fold, load now without competing with the headline
                                    loading={eager ? "eager" : "lazy"}
                                    fetchPriority={eager ? "low" : undefined}
                                    className="object-cover"
                                />
                            </div>
                        ))}
                    </div>
                ))}
            </div>
        </div>
    )
}
