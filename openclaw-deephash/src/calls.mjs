import { DeepHashClient } from "./client.mjs";

const id = { type:"string", pattern:"^[a-zA-Z0-9_-]{12,80}$",
  description:"Use a new UUID per user request. Reuse the same value on retry to avoid ringing twice." };
const fields = {
  message: { type:"string", minLength:1, maxLength:160, description:"Brief spoken alert in the owner’s preferred language. Exclude passwords, codes and sensitive information." },
  destination: { type:"string", pattern:"^\\+1[2-9][0-9]{2}[2-9][0-9]{6}$", description:"The number requested by the user in +1 format." },
  id: { type:"string", pattern:"^[a-f0-9]{32}$", description:"Call ID returned by the original request." },
};

function callingTool(mode, field, description) {
  const status = field === "id";
  const properties = status ? {id:fields.id} : {[field]:fields[field],request_id:id};
  return {
    name: "deephash_"+mode, description,
    inputSchema: {type:"object",additionalProperties:false,properties,required:Object.keys(properties)},
    async execute(client, args, ctx = {}) {
      if (Object.keys(args).some(k=>!Object.hasOwn(properties,k))) throw new Error("Unexpected call parameter");
      for (const [k,spec] of Object.entries(properties)) {
        const value=args[k];
        if (typeof value!=="string" || !value.trim() || /\p{C}/u.test(value)
          || (spec.pattern && !new RegExp(spec.pattern).test(value)) || (spec.maxLength && [...value].length>spec.maxLength)) {
          throw new Error("Invalid "+k);
        }
      }
      if (field === "message" && !/[\p{L}\p{N}]/u.test(args.message)) throw new Error("Invalid message");
      const result = status
        ? await client.request("GET","/ai/agent/calls/"+args.id,undefined,ctx.signal)
        : await client.request("POST","/ai/agent/calls",{mode,...args},ctx.signal);
      if (result.status === "pending") {
        result.review_url = client.apiBase + "/openclaw/calls";
        result.next_step = "Give the owner this URL to sign in and review the number. Do not approve the call yourself.";
      }
      return result;
    },
  };
}

export const CALL_TOOLS = [
  callingTool("call_me","message","Call the owner's verified mobile with a spoken alert, only on their explicit request. Prepaid, up to 5 cents. A queued call has not been delivered."),
  callingTool("connect_me","destination","Request a live call between the owner and a number they chose. Requires review on the DeepHash page and pressing 1 on the owner's phone. Up to 50 cents. No AI speaks to the destination."),
  callingTool("call_status","id","Check the outcome of your own DeepHash call. Never repeat a call because the outcome is unknown."),
];

export function callingClient(key,apiBase,fetchImpl) {
  if (!key) throw new Error("A separate DeepHash calling key is required");
  const client = new DeepHashClient({apiKey:key,apiBase,fetchImpl});
  const url = new URL(client.apiBase);
  if (url.protocol!=="https:" || url.username || url.password || url.hash || url.search) throw new Error("Calling requires HTTPS");
  return client;
}
