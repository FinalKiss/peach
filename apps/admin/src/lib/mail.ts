import 'server-only';
import { emailConfigured, sendEmail, type EmailMessage, type SendResult } from '@peach/core/notifications';

const config = () => ({ apiKey: process.env.RESEND_API_KEY, from: process.env.PEACH_EMAIL_FROM });

export const mailConfigured = (): boolean => emailConfigured(config());
export const send = (message: EmailMessage): Promise<SendResult> => sendEmail(config(), message);
