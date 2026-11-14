// Runnering's logos, hand-drawn in one colour (the "Runnering logo" design canvas).

/**
 * The striding R: the R's stem kicks back like a trailing leg and its leg strides forward.
 * At icon sizes the speed marks and ground line are left out so the R stays clear.
 */
export function StridingR({ size, color = '#fff' }: { size: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 200 200" aria-hidden="true">
      <g transform="translate(100 100) scale(0.82) translate(-80 -94)" fill="none" stroke={color} strokeWidth="20" strokeLinecap="round" strokeLinejoin="round">
        <path d="M66 38 L64 116 L48 142 L28 136" />
        <path d="M66 40 C104 32 132 46 130 70 C128 92 100 100 68 96" />
        <path d="M84 98 L114 120 L110 152 L130 154" />
      </g>
    </svg>
  )
}

/** The wordmark that runs: "runnering" in a hand-drawn line, its u running on two legs. */
export function Wordmark({ width, className }: { width: number; className?: string }) {
  return (
    <svg className={className} role="img" aria-label="Runnering" width={width} height={Math.round((width * 170) / 460)} viewBox="0 0 460 170" fill="none" stroke="currentColor" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round">
      <path d="M22 60 L21 110" />
      <path d="M21 77 C25 65 37 58 50 62" />
      <path d="M66 60 L66 86 C66 101 75 110 86 110 C97 110 106 101 106 86 L107 60" />
      <path d="M86 110 L103 127 L97 148 L113 151" />
      <path d="M86 110 L74 131 L52 127 L47 118" />
      <path d="M124 110 L124 60" />
      <path d="M124 75 C128 63 137 58 146 58 C156 58 161 66 161 77 L161 110" />
      <path d="M176 110 L176 60" />
      <path d="M176 75 C180 63 189 58 198 58 C208 58 213 66 213 77 L213 110" />
      <path d="M231 86 L267 86 C267 70 258 60 247 60 C236 60 229 70 229 85 C229 100 237 110 249 110 C257 110 263 106 267 100" />
      <path d="M285 60 L285 110" />
      <path d="M285 77 C289 65 301 58 314 62" />
      <path d="M330 66 L330 110" />
      <circle cx="330" cy="45" r="6" fill="currentColor" stroke="none" />
      <path d="M348 110 L348 60" />
      <path d="M348 75 C352 63 361 58 370 58 C380 58 385 66 385 77 L385 110" />
      <circle cx="421" cy="84" r="22" />
      <path d="M443 60 L443 118 C443 136 427 143 410 137" />
      <path d="M40 163 L124 163" strokeWidth="8" />
    </svg>
  )
}
