import { createPagesServerClient } from '@supabase/auth-helpers-nextjs';

export async function getSession(arg: Parameters<typeof createPagesServerClient>[0]) {
  const supabase = createPagesServerClient(arg);
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || !user) return null;
  const {
    data: { session },
    error: sessionError,
  } = await supabase.auth.getSession();
  return !sessionError && session ? { ...session, user } : null;
}
