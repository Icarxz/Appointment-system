// Put a list from the server on the page, for the dashboards that refresh by themselves every few seconds.
// If one refresh fails (server error, expired log in, dropped connection), the list already shown stays and the next
// refresh tries again. Without this check an error reply was used as the list, and the whole page crashed.
export async function refreshList<T>(request: Promise<Response>, show: (rows: T[]) => void): Promise<void> {
  let data: unknown;
  try {
    const response = await request;
    if (!response.ok) return;
    data = await response.json();
  } catch {
    return;
  }
  if (Array.isArray(data)) show(data as T[]);
}
