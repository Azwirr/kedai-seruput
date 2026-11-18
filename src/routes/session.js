// Sign in and out of the staff and owner pages. The PIN decides the role.
import { DomainError } from '../errors.js';

export function sessionRoutes({ auth }) {
  return [
    {
      method: 'POST',
      pattern: /^\/api\/auth\/login$/,
      handler: ({ body, res, address }) => {
        const { role, cookie } = auth.login(body?.pin, address);
        res.setHeader('set-cookie', cookie);
        return { role };
      },
    },
    {
      method: 'POST',
      pattern: /^\/api\/auth\/logout$/,
      handler: ({ res }) => {
        res.setHeader('set-cookie', auth.logoutCookie());
        return { signedOut: true };
      },
    },
    {
      method: 'GET',
      pattern: /^\/api\/auth\/me$/,
      handler: ({ session }) => {
        if (!session) throw new DomainError('Not signed in.', 401);
        return { role: session.role };
      },
    },
  ];
}
