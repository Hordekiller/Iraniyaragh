import { Star } from 'lucide-react'

export function RatingStars({ value, size = 16 }: { value: number; size?: number }) {
  return (
    <span className="inline-flex shrink-0" aria-hidden="true">
      {[1, 2, 3, 4, 5].map(star => {
        const percent = Math.round(Math.max(0, Math.min(1, value - star + 1)) * 100)
        return (
          <span key={star} className="relative">
            <Star size={size} className="fill-slate-200 text-slate-200" />
            {percent > 0 && (
              <Star size={size} className="absolute inset-0 fill-amber-400 text-amber-400"
                style={{ clipPath: `inset(0 0 0 ${100 - percent}%)` }} />
            )}
          </span>
        )
      })}
    </span>
  )
}
