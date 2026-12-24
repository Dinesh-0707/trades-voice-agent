import twilio from "twilio";

export function validateTwilioSignature(
  requestUrl: string,
  params: Record<string, string>,
  signature: string | null
) {
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  if (!authToken) {
    // Fail closed: without the token no request can be shown to come from Twilio.
    return false;
  }
  if (!signature) return false;
  return twilio.validateRequest(authToken, signature, requestUrl, params);
}
