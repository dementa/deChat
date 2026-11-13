/**
 * Phone numbers are stored in international form: "+254712345678".
 * Local numbers ("0712 345 678") get the country code picked in the form.
 */
export function normalizePhone(input: string, countryCode = ""): string | null {
  const raw = input.trim();
  if (!raw) return null;
  let digits = raw.replace(/[^\d+]/g, "");
  if (digits.startsWith("00")) digits = `+${digits.slice(2)}`;
  if (!digits.startsWith("+")) {
    const cc = countryCode.replace(/\D/g, "");
    if (!cc) return null;
    digits = `+${cc}${digits.replace(/^0+/, "")}`;
  }
  const body = digits.slice(1).replace(/\D/g, "");
  // E.164: up to 15 digits, country codes never start with 0.
  if (body.length < 8 || body.length > 15 || body.startsWith("0")) return null;
  return `+${body}`;
}

/** "+254712345678" → "+254 •••• •• 678" (enough to recognise, not to read off a screen). */
export const maskPhone = (phone: string) => `${phone.slice(0, 4)} •••• ${phone.slice(-3)}`;

/** Countries for the phone field (most likely first), with a guess from the device's time zone. */
export const COUNTRIES: { code: string; name: string; zones: string[] }[] = [
  { code: "254", name: "Kenya", zones: ["Africa/Nairobi"] },
  { code: "256", name: "Uganda", zones: ["Africa/Kampala"] },
  { code: "255", name: "Tanzania", zones: ["Africa/Dar_es_Salaam"] },
  { code: "250", name: "Rwanda", zones: ["Africa/Kigali"] },
  { code: "257", name: "Burundi", zones: ["Africa/Bujumbura"] },
  { code: "251", name: "Ethiopia", zones: ["Africa/Addis_Ababa"] },
  { code: "211", name: "South Sudan", zones: ["Africa/Juba"] },
  { code: "243", name: "DR Congo", zones: ["Africa/Kinshasa", "Africa/Lubumbashi"] },
  { code: "237", name: "Cameroon", zones: ["Africa/Douala"] },
  { code: "234", name: "Nigeria", zones: ["Africa/Lagos"] },
  { code: "233", name: "Ghana", zones: ["Africa/Accra"] },
  { code: "225", name: "Côte d'Ivoire", zones: ["Africa/Abidjan"] },
  { code: "221", name: "Senegal", zones: ["Africa/Dakar"] },
  { code: "27", name: "South Africa", zones: ["Africa/Johannesburg"] },
  { code: "260", name: "Zambia", zones: ["Africa/Lusaka"] },
  { code: "263", name: "Zimbabwe", zones: ["Africa/Harare"] },
  { code: "265", name: "Malawi", zones: ["Africa/Blantyre"] },
  { code: "258", name: "Mozambique", zones: ["Africa/Maputo"] },
  { code: "20", name: "Egypt", zones: ["Africa/Cairo"] },
  { code: "212", name: "Morocco", zones: ["Africa/Casablanca"] },
  { code: "44", name: "United Kingdom", zones: ["Europe/London"] },
  { code: "1", name: "USA / Canada", zones: ["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Toronto"] },
];

export function guessCountry(): string {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return COUNTRIES.find((c) => c.zones.includes(zone))?.code ?? "254";
  } catch {
    return "254";
  }
}
