import { env } from '../env';

/**
 * Sends a transactional SMS. No provider is connected yet: 'console' writes to the server log, so real phones
 * receive nothing until a provider such as MSG91 or Twilio is added as another case here. In India the sender
 * and templates must also be registered on DLT.
 */
export async function sendSms(phone: string, message: string): Promise<void> {
  switch (env.smsProvider) {
    case 'console':
      if (!env.isTest) console.log(`[sms] to ${phone}: ${message}`);
      return;
    default:
      throw new Error(`Unknown SMS_PROVIDER: ${env.smsProvider}`);
  }
}

/** For invitations: the owner already has the link to share, so an SMS outage must not fail the request. */
export const sendSmsBestEffort = (phone: string, message: string) =>
  sendSms(phone, message).catch((error) => console.error('[sms] failed', error));

/** True when OTPs may be echoed to the client so the app can be exercised without a provider. */
export const exposeDevOtp = () => !env.isProd && env.smsProvider === 'console';
