import { DeepHashClient } from "./client.mjs";

const id = { type:"string", pattern:"^[a-zA-Z0-9_-]{12,80}$",
  description:"Use a new UUID per user request. Reuse the same value on retry to avoid ringing twice." };
const fields = {
  message: { type:"string", minLength:1, maxLength:160, description:"Brief spoken alert in the owner’s preferred language. Exclude passwords, codes and sensitive information." },
  destination: {
    type: "string",
    pattern: "^ *(?:\\+?1[ .-]?)?(?:\\([2-9][0-9]{2}\\)|[2-9][0-9]{2})[ .-]?[2-9][0-9]{2}[ .-]?[0-9]{4} *$",
    description: "Pass the user's number with its area code. DeepHash adds +1 from the verified account when omitted. Preserve any explicit country code. Never guess missing digits.",
  },
  contact: {type:"string", pattern:"^(?:[2-9]|\\p{L}[\\p{L}\\p{M}\\p{N} .’'_-]{0,39})$",
    description:"Exact speed dial name enabled by the owner, or their assigned key 2–9. Never guess a name or look up unrelated contacts."},
  scheduled_at: {type:"string",pattern:"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2})?(Z|[+-][0-9]{2}:[0-9]{2})$",
    description:"First future call as ISO 8601 with explicit UTC offset. Use the owner's calendar and local time. Ask if the date, time or zone is unclear."},
  delay_minutes: {type:"integer",minimum:1,maximum:43200,description:"For a relative request like in 20 minutes. Omit scheduled_at."},
  time_zone: {type:"string",maxLength:64,description:"IANA time zone of the requested call, required for weekly repeats."},
  repeat: {type:"string",enum:["once","weekly"],description:"Only use weekly at the user's explicit request. Stops at calling key expiry."},
  id: { type:"string", pattern:"^[a-f0-9]{32}$", description:"Call ID returned by the original request." },
};

function callingTool(mode, field, description) {
  const status = field === "id";
  const dial = mode === "connect_me";
  const properties = status ? {id:fields.id} : {[field]:fields[field],request_id:id};
  if (dial) for (const k of ["contact","scheduled_at","delay_minutes","time_zone","repeat"]) properties[k]=fields[k];
  return {
    name: "deephash_"+mode, description,
    inputSchema: {type:"object",additionalProperties:false,properties,required:dial?["request_id"]:Object.keys(properties)},
    async execute(client, args, ctx = {}) {
      if (Object.keys(args).some(k=>!Object.hasOwn(properties,k))) throw new Error("Unexpected call parameter");
      if (dial) {
        const has = key=>Object.hasOwn(args,key);
        if (has("destination") === has("contact")) throw new Error("Provide exactly one destination or contact");
        if ((has("scheduled_at") && has("delay_minutes")) ||
            ((has("time_zone") || has("repeat")) && !has("scheduled_at") && !has("delay_minutes")) ||
            (args.repeat === "weekly" && !has("time_zone"))) throw new Error("Invalid schedule");
      }
      for (const [k,spec] of Object.entries(properties)) {
        if (dial && k!=="request_id" && !Object.hasOwn(args,k)) continue;
        if (spec.type==="integer") {
          if (!Number.isInteger(args[k]) || args[k]<spec.minimum || args[k]>spec.maximum) throw new Error("Invalid "+k);
          continue;
        }
        const value=args[k];
        if (typeof value!=="string" || !value.trim() || /\p{C}/u.test(value)
          || (spec.pattern && !new RegExp(spec.pattern,"u").test(value)) || (spec.enum && !spec.enum.includes(value)) || (spec.maxLength && [...value].length>spec.maxLength)) {
          throw new Error("Invalid "+k);
        }
      }
      if (field === "message" && !/[\p{L}\p{N}]/u.test(args.message)) throw new Error("Invalid message");
      const result = status
        ? await client.request("GET","/ai/agent/calls/"+args.id,undefined,ctx.signal)
        : await client.request("POST","/ai/agent/calls",{mode,...args},ctx.signal);
      if (result.status === "pending") {
        result.review_url = client.apiBase + "/openclaw/calls";
        result.next_step = "Ask the owner to review the destination, dates, time zone and cost in DeepHash Chats → OpenClaw or at this review link. Only the owner can approve. Nothing is scheduled until approved.";
      }
      return result;
    },
  };
}

export const CALL_TOOLS = [
  callingTool("call_me","message","Call the owner's verified mobile with a spoken alert, only on their explicit request. Prepaid, up to 5 cents. A queued call has not been delivered."),
  callingTool("connect_me","destination","Dial now, later or weekly only on the owner's explicit request. Provide either destination with area code or contact by saved speed dial name or key. For a future call submit the time now, never place a second request later. The owner approves and presses 1 on their phone. Up to 50 cents per call. No AI speaks to the destination."),
  callingTool("call_status","id","Check the outcome of your own DeepHash call. Never repeat a call because the outcome is unknown."),
];

export function callingClient(key,apiBase,fetchImpl) {
  if (!key) throw new Error("A separate DeepHash calling key is required");
  const client = new DeepHashClient({apiKey:key,apiBase,fetchImpl});
  const url = new URL(client.apiBase);
  if (url.protocol!=="https:" || url.username || url.password || url.hash || url.search) throw new Error("Calling requires HTTPS");
  return client;
}
