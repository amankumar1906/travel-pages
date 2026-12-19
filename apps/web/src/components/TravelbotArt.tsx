export function BotMark({ className }: { className: string }) {
  return <svg className={className} viewBox="0 0 40 40" fill="none" aria-hidden="true">
    <circle cx="20" cy="20" r="20" fill="currentColor" />
    <path d="m8 18 24-9-8.9 23-4.4-10-10.7-4Z" fill="#fffbf0" stroke="#fffbf0" strokeLinejoin="round" strokeWidth="1.4" />
    <path d="m16 21 15-11-11.6 13.1-.6 4.4-2.8-6.5Z" fill="currentColor" />
  </svg>;
}

// An ink and paper illustration, echoing the postmark on the trip cover.
export function AirMail({ className }: { className: string }) {
  return <svg viewBox="0 0 248 97" className={className} fill="none" aria-hidden="true">
    <g strokeLinecap="round" strokeLinejoin="round">
      <g transform="rotate(-8 124 50)">
        <rect x="89" y="11" width="75" height="76" rx="2" fill="#f7ecdc" stroke="#c9966b" strokeWidth="3.5" strokeDasharray="1 5" />
        <path d="M96 18h61v62H96z" fill="#faf4e8" stroke="#c48652" strokeWidth=".8" />
        <circle cx="137" cy="37" r="10" fill="#d16643" />
        <path d="M97 57l13-15 5 5 10-12 20 21 6-5 5 5v22H97Z" fill="#957453" />
        <path d="m116 48 9-13 12 13-8-4 1 6-6-8-1 5-2-2Z" fill="#fff8eb" />
        <path d="M97 53q13 1 25 10 17-13 34-9v24H97Z" fill="#425a4a"/>
        <path d="M97 64q38 6 59-4v18H97Z" fill="#e6dec1"/>
        <path d="m108 67 18 1m0 5 22-1m-44 2 9 1" stroke="#9c9777" />
      </g>
      <path d="M4 66q17-21 41-16c42 10 12-34-1-11s13 51 58 32" stroke="#af7046" strokeDasharray="3 4" strokeWidth="1.4" />
      <g stroke="#5b4535" opacity=".84">
        <circle cx="164" cy="56" r="21"/>
        <circle cx="164" cy="56" r="18.3" strokeDasharray="2.1 2"/>
        {[51,56,61].map(y => <path key={y} d={"M181 " + y + "q8-5 17 0t18 0t18 0"}/>)}
        <path d="m156 57 16-7-6 14-3-6-7-1Z" fill="#5b4535" />
      </g>
    </g>
  </svg>;
}
