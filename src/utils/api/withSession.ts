import { createPagesServerClient, type Session } from '@supabase/auth-helpers-nextjs';
import type { NextApiRequest, NextApiResponse } from 'next';

import { unauthorized } from '../../lib/api/ApiError';

type Arg = (req: NextApiRequest, res: NextApiResponse, session: Session) => void;

export async function withSession(api: Arg, req: NextApiRequest, res: NextApiResponse) {
  const supabase = createPagesServerClient({ req, res });
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || !user) throw unauthorized();
  const {
    data: { session },
    error: sessionError,
  } = await supabase.auth.getSession();

  if (sessionError || !session) {
    throw unauthorized();
  }

  return api(req, res, { ...session, user });
}
