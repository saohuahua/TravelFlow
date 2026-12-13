/** Scope retries to the exact command in this mounted form. */
export function useCommandKey() {
  let previous: string | undefined;
  let key: string;
  return (body: unknown) => {
    const next = JSON.stringify(body);
    if (previous !== next || !key) key = crypto.randomUUID();
    previous = next;
    return key;
  };
}
