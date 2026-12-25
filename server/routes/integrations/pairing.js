import { HttpError } from '../../http/errors.js';
import { clientAddress, readJson } from '../../http/request.js';
import { json } from '../../http/response.js';
import { PAIRING_BODY_MAX_BYTES } from '../../services/pairing.js';

const allowHeader = { Allow: 'GET, HEAD, POST, DELETE' };

export function createPairingRoute(config, pairing) {
  return async context => {
    const { request } = context;
    if (request.method === 'GET' || request.method === 'HEAD') {
      return json(pairing.status());
    }
    if (request.method === 'POST') {
      const ip = clientAddress(request, config);
      pairing.checkPostRateLimit(ip);
      const body = await readJson(request, true, PAIRING_BODY_MAX_BYTES);
      return json(await pairing.pair(body));
    }
    if (request.method === 'DELETE') {
      const ip = clientAddress(request, config);
      pairing.checkDeleteRateLimit(ip);
      const authorization = request.headers.authorization;
      const supplied = typeof authorization === 'string' ? /^Bearer ([^\s]+)$/.exec(authorization)?.[1] : undefined;
      return json(pairing.unpair(supplied, ip));
    }
    throw new HttpError(405, 'METHOD_NOT_ALLOWED', '不支持该请求方法', allowHeader);
  };
}
