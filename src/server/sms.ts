import "server-only";

/**
 * SMS through Africa's Talking. Set in the server environment (/srv/dechat/env):
 *   AT_USERNAME   your Africa's Talking app username ("sandbox" for the sandbox)
 *   AT_API_KEY    its API key
 *   AT_SENDER_ID  optional registered sender ID / short code
 * Without them, in development the message is printed to the server log instead.
 */
export class SmsError extends Error {}

export const smsConfigured = () => !!(process.env.AT_USERNAME && process.env.AT_API_KEY);

export async function sendSms(to: string, message: string) {
  const username = process.env.AT_USERNAME;
  const apiKey = process.env.AT_API_KEY;
  if (!username || !apiKey) {
    if (process.env.NODE_ENV !== "production" || process.env.DECHAT_SMS_LOG === "1") {
      console.log(`[sms:dev] to ${to}: ${message}`);
      return;
    }
    throw new SmsError("Text messages aren't set up yet");
  }
  const host = username === "sandbox" ? "https://api.sandbox.africastalking.com" : "https://api.africastalking.com";
  const body = new URLSearchParams({ username, to, message });
  if (process.env.AT_SENDER_ID) body.set("from", process.env.AT_SENDER_ID);
  let res: Response;
  try {
    res = await fetch(`${host}/version1/messaging`, {
      method: "POST",
      headers: { apiKey, Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new SmsError("Couldn't reach the SMS service. Try again.");
  }
  const data = (await res.json().catch(() => null)) as {
    SMSMessageData?: { Recipients?: { status?: string; statusCode?: number }[]; Message?: string };
  } | null;
  const recipient = data?.SMSMessageData?.Recipients?.[0];
  // 100 Processed, 101 Sent, 102 Queued.
  if (!res.ok || !recipient || ![100, 101, 102].includes(recipient.statusCode ?? 0)) {
    console.error("[sms] send failed", res.status, recipient?.status ?? data?.SMSMessageData?.Message ?? "");
    throw new SmsError(
      recipient?.status === "InvalidPhoneNumber" ? "That phone number isn't valid" : "Couldn't send the text message. Try again.",
    );
  }
}
