import type { CSSProperties, ReactNode } from 'react'

function Line({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={style}
    >
      {children}
    </svg>
  )
}

export const Check = () => (
  <Line style={{ strokeWidth: 3.6 }}>
    <path d="M4 13l5 5L20 6" />
  </Line>
)

export const Camera = () => (
  <Line>
    <path d="M3 8h4l2-3h6l2 3h4v11H3z" />
    <circle cx="12" cy="13" r="3.6" />
  </Line>
)

export const Mic = () => (
  <Line>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0014 0M12 18v3" />
  </Line>
)

export const Pencil = () => (
  <Line>
    <path d="M4 20l1-4L16 5l3 3L8 19z" />
    <path d="M13 20h7" />
  </Line>
)

export const Bag = () => (
  <Line>
    <path d="M5 9h14l-1.5 11h-11zM8.5 9a3.5 3.5 0 017 0" />
  </Line>
)

export const Tofu = () => (
  <svg viewBox="0 0 48 48" aria-hidden="true">
    <path d="M5 17l19-8 19 8-19 9z" fill="#fffdf3" />
    <path d="M5 17v14l19 9V26z" fill="#efe6cb" />
    <path d="M43 17v14l-19 9V26z" fill="#dfd3b0" />
    <path
      d="M5 17l19-8 19 8v14l-19 9-19-9zM5 17l19 9 19-9M24 26v14"
      fill="none"
      stroke="#8a7a4c"
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
  </svg>
)

export const BasketHandle = () => (
  <svg viewBox="0 0 132 96" aria-hidden="true">
    <path
      d="M20 50C20 2 112 2 112 50"
      fill="none"
      stroke="var(--ink)"
      strokeWidth="6"
      strokeLinecap="round"
    />
  </svg>
)

/** Hides the lower half of whatever is in the basket. */
export const BasketFront = () => (
  <svg viewBox="0 0 132 96" aria-hidden="true">
    <path
      d="M9 46h114a6 6 0 016 7l-7 34a10 10 0 01-10 8H20a10 10 0 01-10-8L3 53a6 6 0 016-7z"
      fill="var(--ink)"
    />
    <path
      d="M24 62v18M45 62v18M66 62v18M87 62v18M108 62v18"
      stroke="var(--field)"
      strokeWidth="6"
      strokeLinecap="round"
    />
  </svg>
)
