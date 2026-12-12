// Tell the server this person is logging out, for the Admin's activity log. Call it before the stored log in is cleared.
// It never waits and never fails: without a connection the log out still happens, only unrecorded.
export function recordLogOut(apiUrl: string): void {
  const token = localStorage.getItem('token');
  if (!token) return;
  fetch(`${apiUrl}/api/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, keepalive: true })
    .catch(() => {});
}
