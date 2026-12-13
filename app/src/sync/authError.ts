// The query string is untrusted. Only display fixed messages.
const messages = new Map<string, string>([
  ["reauth_account_mismatch", "That sign-in belongs to a different account. Verify with a connected account and try again."],
  ["provider_not_linked", "That sign-in method is no longer connected. Choose a connected method."],
  ["auth_disabled", "This sign-in method is unavailable. Try another connected method."],
  ["too_many_login_attempts", "Too many sign-in attempts. Wait a minute and try again."],
  ["invalid_link_provider", "Choose a sign-in method listed under Manage account."],
  ["session_changed", "Your session changed. Check which account is signed in and try again."],
  ["unauthenticated", "Sign in again to resume cloud sync."],
  ["provider_already_linked", "This provider is already connected. Check Manage account."],
  ["last_provider", "Connect another sign-in method before removing this one."],
  ["reauth_required", "Sign in again before changing linked providers."],
  ["cancelled", "Sign-in cancelled. Your runs are unchanged."],
  ["identity_already_linked", "This sign-in method belongs to another LockeLab account. Sign in with it separately to access those runs."],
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
