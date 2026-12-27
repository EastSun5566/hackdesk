/** What the requests that went through gave. Each of the others said why it didn't. */
export async function getDone<T>(requests: Promise<T>[]) {
  return (await Promise.allSettled(requests)).flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
}
