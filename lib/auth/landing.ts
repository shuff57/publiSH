// LeftHandDev signs in admins and shoppers through one button, and the sign-in does not know which
// it will be until it is over. Both land on /account; this says where /account sends each.
/** Where /account sends a visitor with this role: null means stay (a customer). */
export function accountRedirect(role: string | undefined): string | null {
  if (role === 'admin') return '/admin/pieces';
  if (role === 'customer') return null;
  return '/login?callbackUrl=/account';
}
