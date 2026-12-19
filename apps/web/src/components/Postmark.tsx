import { useId } from "react";

export function Postmark({ className }: { className?: string }) {
  const id = useId();
  return (
    <svg className={className} viewBox="0 0 120 120" aria-hidden="true" fill="none"
      stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round">
      <defs>
        <path id={id + "top"} d="M16 60a44 44 0 0 1 88 0" />
        <path id={id + "bottom"} d="M9 60a51 51 0 0 0 102 0" />
      </defs>
      <circle cx="60" cy="60" r="57" strokeWidth="2.4" />
      <circle cx="60" cy="60" r="54" strokeWidth=".8" />
      <circle cx="60" cy="60" r="38.5" strokeWidth="1.2" />
      <g fill="currentColor" stroke="none" textAnchor="middle" fontFamily="Arial, sans-serif" fontWeight="700">
        <text fontSize="11.8" letterSpacing="3.2">
          <textPath href={"#" + id + "top"} startOffset="50%">KYOTO</textPath>
        </text>
        <text fontSize="10.8" letterSpacing="3">
          <textPath href={"#" + id + "bottom"} startOffset="50%">JAPAN</textPath>
        </text>
        <path d="m14 53 1.7 4.7 5 .3-4 3 1.5 5-4.2-3-4.2 3 1.5-5-4-3 5-.3ZM106 53l1.7 4.7 5 .3-4 3 1.5 5-4.2-3-4.2 3 1.5-5-4-3 5-.3Z"/>
      </g>
      <circle cx="75" cy="44" r="6.5" fill="currentColor" stroke="none"/>
      <path d="M60 27v13m-2-9h4m-4 3h4m-5 3h6M38 80h44m-38-9v9h32v-9M51 73v6m9-6v6m9-6v6M48 61v5m24-5v5M50 51v5m20-5v5" />
      <path fill="currentColor" d="M60 38q-6 9-18 9l6 4h24l6-4q-12 0-18-9Zm-6 17q-7 4-15 3l8 4h26l8-4q-8 1-15-3Zm-3 10q-8 5-16 3l8 4h34l8-4q-8 2-16-3Z"/>
      <path d="M37 84h46m-39 4h31M26 74l7-11 3 1 4-5m54 15-7-11-3 1-4-5" />
    </svg>
  );
}
