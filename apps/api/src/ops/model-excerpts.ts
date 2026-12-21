// Only for signed operator captures and controlled evaluations. This is an
// allowlisted view of provider data, never a dump of the HTTP request.
type Fields = Record<string, unknown>;
const object = (data: unknown): data is Fields => !!data && typeof data === "object" && !Array.isArray(data);
const unavailable = { text: '{"status":"unavailable"}', truncated: false };
const hidden = "[redacted]";

// Parse JSON that Travelbot embeds in message text, arguments and tool results.
// New fields are private by default, including IDs, pins, files and headers.
const fields = new Set([
  "role", "content", "text", "message", "messages", "previous", "category", "history", "context", "memory",
  "preferences", "constraints", "avoid", "decisions", "remove", "today", "conversation", "question", "answer",
  "plan", "start", "end", "cover", "headings", "heading", "outline", "title", "commitments", "requested",
  "days", "date", "overnight", "checkIn", "checkOut", "stops", "activities", "time", "name", "address", "notes", "visitMinutes", "fixed", "required",
  "index", "issues", "allowedChanges", "changes", "refineAddress", "backupAllowed", "replace", "replacement", "backup",
  "kind", "suggestions", "reason", "status", "known", "day", "stop", "from", "to", "fromDay", "fromStop", "toDay",
  "toStop", "viaDay", "viaStop", "mode", "travel", "source", "travelMinutes", "minutes", "km", "directMinutes",
  "viaMinutes", "extraMinutes", "directKm", "viaKm", "excludesVisit", "forecasts", "location", "forecast", "advice",
  "ifUnavailable", "type", "description", "parameters", "strict", "properties", "additionalProperties", "items",
  "enum", "const", "anyOf", "oneOf", "allOf", "minimum", "maximum", "minLength", "maxLength", "minItems",
  "maxItems", "pattern", "format", "schema",
]);

// Mask a whole free-text field if it resembles contact, credential or ticket
// data. These heuristics cannot anonymize arbitrary travel conversations.
const identity = /\b(?:pnr|passport|passenger|record locator|birthday|date of birth|dob|my name is|my (?:home )?address is|boarding pass|e-?ticket|credit card|ssn)\b/i;
const booking = /\b(?:booking|reservation|confirmation|ticket)\s*(?:(?:code|number|id|no|ref(?:erence)?)\b|[:#])/i;
const credential = /\b(?:bearer\s+|authorization|cookie\s*:|api[-_ ]?key|token\s*[:=]|access[-_ ]?token|sk-[a-z-]+|secret|password|encrypted_content|bookingText|image_url|data:[^,\s]*;base64|[a-z]+:\/\/)/i;
const contact = /\S@\S|(?:\d[()+ .-]*){9}|\b[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\b|[a-z\d+/_-]{32,}/i;

function clean(data: unknown, depth = 0, toolSchema = false): unknown {
  if (depth > 18) return hidden;
  if (typeof data === "string") {
    if (/^\s*[{[]/.test(data)) {
      try { return clean(JSON.parse(data), depth + 1); }
      catch { return hidden; } // A broken JSON fragment could contain private fields.
    }
    return identity.test(data) || booking.test(data) || credential.test(data) || contact.test(data) ? hidden : data;
  }
  if (Array.isArray(data)) return data.map(item => clean(item, depth + 1, toolSchema));
  if (!object(data)) return data;
  if (typeof data.type === "string" && /reasoning|image|file|audio|error/.test(data.type)) return hidden;
  return Object.fromEntries(Object.entries(data)
    .filter(([key, value]) => fields.has(key) || (toolSchema && key === "query" && object(value)))
    .map(([key, value]) => [key, clean(value, depth + 1, toolSchema)]));
}

function items(data: unknown[], input: boolean) {
  const result: Fields[] = [];
  // Hosted actions contain generated queries, source URLs and untrusted
  // snippets, including when Azure output is replayed to a custom tool.
  const hasWeb = data.some(part => object(part) && part.type === "web_search_call");
  const searches = new Set<unknown>();
  for (const part of data) {
    if (!object(part)) continue;
    if (part.type === "web_search_call") {
      const type = object(part.action) ? part.action.type : undefined;
      result.push({
        type: part.type,
        status: part.status === "completed" || part.status === "failed" || part.status === "incomplete" ? part.status : undefined,
        action: type === "search" || type === "open_page" || type === "find_in_page" ? { type } : undefined,
      });
    } else if (part.type === "function_call") {
      const search = part.name === "search_web";
      if (search) searches.add(part.call_id);
      result.push({ type: part.type, name: clean(part.name), arguments: search ? hidden : clean(part.arguments) });
    } else if (input && part.type === "function_call_output") {
      result.push({ type: part.type, output: searches.has(part.call_id) ? hidden : clean(part.output) });
    } else if (part.type === "message" || (input && !part.type && part.role === "user")) {
      if (hasWeb && part.type === "message") continue;
      const content = Array.isArray(part.content)
        ? part.content.filter(value => object(value) && (value.type === "output_text" || (input && value.type === "input_text")))
          .map(({ type, text }) => ({ type, text: clean(text) }))
        : clean(part.content);
      if (Array.isArray(content) ? content.length : typeof content === "string" || object(content)) {
        result.push({ type: part.type, role: clean(part.role), content });
      }
    }
  }
  return result;
}

// Keep the excerpt valid JSON. First shorten large fields, then sample
// long lists from both ends so the latest question and evidence survive.
function excerpt(value: Fields) {
  const budgets = [[Infinity, Infinity], [3000, 30], [900, 12], [240, 6], [100, 2]];
  for (const [size, limit] of budgets) {
    const text = JSON.stringify(value, (_, field) => {
      if (typeof field === "string" && field.length > size) return field.slice(0, size) + "…";
      if (!Array.isArray(field) || field.length <= limit) return field;
      // Keep the outer call sequence and tool list intact. Sample the
      // itinerary, history and schema lists inside the messages instead.
      if (field === value.input || field === value.output || field === value.tools) return field;
      return [...field.slice(0, limit / 2), "…", ...field.slice(-limit / 2)];
    }, 2);
    if (Buffer.byteLength(text) <= 45_000) return { text, truncated: size !== Infinity };
  }
  return { ...unavailable, truncated: true };
}

// A standalone search has only a query as input. In normal Travelbot
// requests, offering search must not hide the conversation or other tools.
export function standaloneSearch(payload: unknown) {
  return object(payload) && !Array.isArray(payload.input) && Array.isArray(payload.tools) &&
    payload.tools.some(tool => object(tool) && tool.type === "web_search");
}

export function modelRequest(payload: unknown) {
  if (!object(payload) || payload.input == null) return unavailable;
  const search = standaloneSearch(payload);
  const choice = payload.tool_choice;
  const forcedSearch = object(choice) && choice.name === "search_web" && choice.type === "function";
  return excerpt({
    input: search ? hidden : Array.isArray(payload.input) ? items(payload.input, true) : clean(payload.input),
    instructions: clean(payload.instructions),
    tools: search ? [{ type: "web_search" }] : clean(payload.tools, 0, true),
    tool_choice: object(choice) && choice.type === "web_search" ? { type: "web_search" }
      : forcedSearch ? { type: "function", name: "search_web" } : choice === "required" ? choice : undefined,
    max_tool_calls: Number.isSafeInteger(payload.max_tool_calls) ? payload.max_tool_calls : undefined,
    text: clean(payload.text),
    max_output_tokens: Number.isSafeInteger(payload.max_output_tokens) ? payload.max_output_tokens : undefined,
    parallel_tool_calls: typeof payload.parallel_tool_calls === "boolean" ? payload.parallel_tool_calls : undefined,
    stream: typeof payload.stream === "boolean" ? payload.stream : undefined,
    store: typeof payload.store === "boolean" ? payload.store : undefined,
  });
}

// Add only the exact answer approved for display, never the unvalidated
// provider message or its URL annotations. The call was already redacted.
export function withWebAnswer(response: string, answer?: string) {
  const call = JSON.parse(response);
  if (call.status !== "completed" || !Array.isArray(call.output) ||
    !call.output.some((item: unknown) => object(item) && item.type === "web_search_call")) return unavailable;
  return excerpt({ status: call.status, output: call.output, answer: clean(answer) });
}

export function modelResponse(payload: unknown, standalone = false) {
  if (!object(payload)) return unavailable;
  const { status } = payload;
  if (status === "failed" || status === "incomplete") return excerpt({ status });
  if (payload.error || (status !== undefined && status !== "completed")) return unavailable;
  if (standalone) {
    const calls = Array.isArray(payload.output)
      ? payload.output.filter(item => object(item) && item.type === "web_search_call") : [];
    return excerpt({ status, output: items(calls, false) });
  }
  const output = Array.isArray(payload.output) ? items(payload.output, false) : [];
  if (output.length) return excerpt({ output, status });
  if (typeof payload.output_text === "string") return excerpt({ output: clean(payload.output_text), status });
  return unavailable;
}
