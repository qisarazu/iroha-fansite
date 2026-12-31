// The integration runner creates a unique administrator for each run.
export async function findActionUploads(prisma, adminId) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(adminId)) {
    throw new Error('Invalid local test administrator ID');
  }
  const objects = await prisma.$queryRaw`
    SELECT name FROM storage.objects
    WHERE bucket_id = 'activity-thumbnail' AND owner_id = ${adminId}`;
  return objects.map(({ name }) => name).filter((name) => /^[A-Za-z0-9_-]{21}\.webp$/.test(name));
}
