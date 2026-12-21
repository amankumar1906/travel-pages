// Native search runs inside the Azure request. We cannot intercept its search
// terms, so withhold the tool for the whole request on signs of private data.
const contact = /@|https?:|www\.|\b[a-z]{2,16}:\/\/|\b(?:mailto|tel):|\b[a-z\d-]+\.[a-z]{2,}\//i;
const credential = /\b(?:password|passcode|api[-_ ]?key|access[-_ ]?token|card number|ssn)\b|\b(?:bearer\s+\S+|token\s*[:=])/i;
const personal = /\b(?:private address|home address|my address is|my name is|passenger name|date of birth|passport (?:number|no|id)|boarding pass|record locator|pnr)\b/i;
const privateStop = /"name"\s*:\s*"(?:home|my (?:house|home)|private (?:meetup|stop|residence))"/i;
const booking = /\b(?:reservation|booking|confirmation|e-?ticket|ticket)\s*(?:[:#]|(?:code|id|ref(?:erence)?|number|no)\b)|\b(?:passenger|travell?er|passport|private|home)\s*[:#]/i;
const bookingCode = /\b(?:reservation|booking|confirmation|ticket) (?:is )?(?=[a-z\d]{5,12}\b)(?=[a-z]*\d)[a-z\d]+\b/i;
const coordinates = /[-+]?\d{1,3}\.\d{3,}(?:\s*,\s*|\s+)[-+]?\d{1,3}\.\d{3,}/;
const date = /\b(?:(?:19|20)\d\d[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/](?:19|20)\d\d)\b/g;
const longNumber = /(?:\d[(). +-]*){9}/;

function sensitive(value: string) {
  // Newlines in serialized chat history are escaped. Dates next to start
  // times, e.g. 2027-04-06 14:00, would otherwise resemble a phone number.
  const text = value.normalize("NFKC").replace(/\\[nrt]|\s/g, " ").replace(/ +/g, " ");
  return contact.test(text) || credential.test(text) || personal.test(text) || privateStop.test(text) ||
    booking.test(text) || bookingCode.test(text) || coordinates.test(text) || longNumber.test(text.replace(date, ""));
}

export function webSafeContext(message: string, context: string): boolean {
  return !sensitive(message) && !sensitive(context);
}
