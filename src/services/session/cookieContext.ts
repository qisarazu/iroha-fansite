import { cookies } from 'next/headers';

export async function cookieContext(): Promise<{ cookies: typeof cookies }> {
  const store = await cookies();
  // auth-helpers-nextjs 0.10 reads the store synchronously, but derives its
  // callback type from Next's now asynchronous cookies() declaration.
  // @ts-expect-error The helper needs the resolved store, not a Promise.
  return { cookies: () => store };
}
