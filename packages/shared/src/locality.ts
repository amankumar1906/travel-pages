// Keep free-form addresses as hints. A shared locality, street or district
// isn't enough evidence to escalate an ordinary overnight question.
export const addressKey = (value: string) => value.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").trim();
const localDetail = /\d|\b(?:ward|district|quarter|street|road|ave|avenue|st|rd|rue|station|airport|park|hotel|market|square|museum)\b/i;

// Build the English region lookup once, only for comma-separated addresses.
// This distinguishes “Gion, Kyoto” from “Kyoto, Japan” without geocoding.
let regions: Set<string> | undefined;
function isRegion(label: string) {
  if (typeof Intl.DisplayNames !== "function") return false;
  if (!regions) {
    const names = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
    const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    regions = new Set(["usa", "uk", "uae"]);
    for (const first of letters) for (const second of letters) {
      const name = names.of(first + second);
      if (name) regions.add(addressKey(name));
    }
  }
  return regions.has(addressKey(label));
}

// Indian postal addresses often end in "city, state PIN, India". A short
// address for the same city can end directly in the city name. Delhi,
// Chandigarh and Puducherry also name cities, so keep them as localities.
// https://www.india.gov.in/directory/contact-directory/state-uts
const indianRegions = new Set([
  "andaman and nicobar islands", "andhra pradesh", "arunachal pradesh", "assam", "bihar", "chhattisgarh",
  "dadra and nagar haveli and daman and diu", "goa", "gujarat", "haryana", "himachal pradesh", "jammu and kashmir",
  "jharkhand", "karnataka", "kerala", "ladakh", "lakshadweep", "madhya pradesh", "maharashtra", "manipur",
  "meghalaya", "mizoram", "nagaland", "odisha", "punjab", "rajasthan", "sikkim", "tamil nadu",
  "telangana", "tripura", "uttar pradesh", "uttarakhand", "west bengal",
]);

function withoutPostalCode(part: string) {
  return part.replace(/^\d{4,6}\s+|[\s-]+(?:\d{3}\s?\d{3}|\d{4,5}(?:-\d{4})?)$/g, "").trim();
}

export function placeLabel(address: string | undefined, distant: boolean) {
  const parts = address?.split(",").map(s => s.trim()).filter(Boolean);
  if (!parts?.length) return;
  const country = parts.length > 1 && isRegion(parts.at(-1)!) ? addressKey(parts.pop()!) : undefined;
  if (/^(?:\d{4,6}|\d{3} \d{3})$/.test(parts.at(-1)!)) parts.pop();
  if (!parts.length) return;
  const tail = parts.pop()!;
  const label = withoutPostalCode(tail);
  const state = (!country || country === "india") && indianRegions.has(addressKey(label));
  // Keep ambiguous abbreviations out of the city comparison unless we
  // have a country or the pins already show a long transfer.
  const abbreviation = (distant || country === "india") && /^[A-Z]{2}$/.test(label);
  const city = state || abbreviation ? parts.at(-1) : label;
  if (!city) return;
  const place = withoutPostalCode(city).replace(/^Downtown\s+/i, "");
  if (place.length > 2 && place.length <= 36 && !localDetail.test(place)) return place;
}

// Keep state and country qualifiers for disambiguation, but don't send a
// street, district or postal code when asking Maps to confirm the city.
export function localityQuery(address: string | undefined) {
  if (!address?.includes(",")) return;
  const city = placeLabel(address, true);
  if (!city) return;
  const parts = address.split(",").map(s => withoutPostalCode(s.trim())).filter(Boolean);
  const index = parts.lastIndexOf(city);
  if (index < 1) return;
  return { city, query: parts.slice(index).join(", ") };
}
