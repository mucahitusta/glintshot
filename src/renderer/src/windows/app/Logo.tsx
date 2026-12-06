export default function Logo({ size = 32 }: { size?: number }): React.JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
      <rect width="64" height="64" rx="16" fill="#3034FF" />
      <path d="M17 26v-5a4 4 0 0 1 4-4h5M38 17h5a4 4 0 0 1 4 4v5M47 38v5a4 4 0 0 1-4 4h-5M26 47h-5a4 4 0 0 1-4-4v-5" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" opacity=".7" />
      <path d="M32 21c1.2 6.6 3.4 8.8 11 11-7.6 2.2-9.8 4.4-11 11-1.2-6.6-3.4-8.8-11-11 7.6-2.2 9.8-4.4 11-11Z" fill="#fff" />
    </svg>
  )
}
