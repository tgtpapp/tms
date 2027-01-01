/** Capture the Super Admin email callback type before Supabase Auth initializes and consumes the URL hash. */
export const initialAdminAuthCallbackType = typeof window === 'undefined'
  ? null
  : new URLSearchParams(window.location.hash.replace(/^#/, '')).get('type');
