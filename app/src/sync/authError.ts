// The query string is untrusted. Only display fixed messages.
const messages = new Map<string, string>([
  ["reauth_required", "Sign in again before changing linked providers."],
  ["cancelled", "Sign-in cancelled."],
  ["identity_already_linked", "That sign-in already belongs to another account."],
  ["invalid_state", "This browser couldn’t match the sign-in attempt. Restart sign-in in one tab."],
  ["expired_state", "Your sign-in timed out. Start again from Settings."],
  ["invalid_callback", "The sign-in response failed validation. Restart sign-in from Settings."],
  ["provider_error", "The provider declined the sign-in request."],
  ["github_credentials", "GitHub rejected LockeLab’s app credentials. The site owner needs to check them."],
  ["github_callback", "GitHub rejected LockeLab’s callback URL. The site owner needs to check it."],
  ["github_code", "GitHub rejected the one-time authorization code. Start a fresh sign-in."],
  ["github_unreachable", "LockeLab couldn’t reach GitHub to exchange the sign-in code."],
  ["github_profile_unreachable", "LockeLab couldn’t reach GitHub to read your profile."],
  ["github_profile_denied", "GitHub declined LockeLab’s profile request."],
  ["token_exchange_failed", "LockeLab couldn’t exchange the sign-in code for an access token."],
  ["identity_verification_failed", "LockeLab couldn’t verify your provider identity."],
]);

export function authErrorMessage(code: string): string {
  return messages.get(code) ?? "Could not complete sign-in. Try again from Settings.";
}
