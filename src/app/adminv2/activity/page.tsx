import { createServerComponentClient } from '@supabase/auth-helpers-nextjs';
import { redirect } from 'next/navigation';

import { getActivities } from '../../../services/activities/server';
import { cookieContext } from '../../../services/session/cookieContext';
import { CreateForm } from './components/CreateForm';
import { List } from './components/List/List';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const supabase = createServerComponentClient(await cookieContext());
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user || !process.env.ADMIN_UUID || user.id !== process.env.ADMIN_UUID) {
    redirect('/');
  }

  const activities = await getActivities();

  return (
    <section>
      <h1>Activity</h1>

      <CreateForm />

      <List activities={activities} />
    </section>
  );
}
