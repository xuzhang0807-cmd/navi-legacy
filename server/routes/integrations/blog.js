import { json } from '../../http/response.js';
import { equalSecret } from '../../services/crypto.js';

export function createBlogNavigationRoute(pairing, navigation) {
  return context => {
    if (context.request.method !== 'GET') return json({ error: 'Read-only endpoint' }, 405);
    const authorization = context.request.headers.authorization;
    if (authorization) {
      const supplied = /^Bearer ([^\s]+)$/.exec(authorization)?.[1];
      const token = pairing.integrationToken();
      if (!token || !supplied || !equalSecret(supplied, token)) {
        return json({ error: '无效的导航集成凭据' }, 401);
      }
      context.viewer = { role: 'blog-integration' };
    }
    return json(navigation.integration(context.viewer));
  };
}
