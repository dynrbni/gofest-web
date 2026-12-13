import { env } from '../../config/env';
import { hmacSha256 } from '../../lib/crypto';

export function registrationOtpHash(email: string, code: string): string {
  return hmacSha256(env.AUTH_REFRESH_TOKEN_SECRET, `registration:${email}:${code}`);
}
