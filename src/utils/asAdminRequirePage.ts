import { createPagesServerClient } from '@supabase/auth-helpers-nextjs';
import type { GetServerSidePropsContext } from 'next';

export const asAdminRequirePage = async (ctx: GetServerSidePropsContext) => {
  const supabase = createPagesServerClient(ctx);
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || !user || !process.env.ADMIN_UUID || user.id !== process.env.ADMIN_UUID) {
    return { redirect: { destination: '/', permanent: false } };
  }
  const {
    data: { session },
    error: sessionError,
  } = await supabase.auth.getSession();
  if (sessionError || !session) {
    return { redirect: { destination: '/', permanent: false } };
  }

  return {
    props: {
      initialSession: { ...session, user },
      user,
    },
  };
};
