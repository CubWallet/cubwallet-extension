import { handleSafeQueue, type HandlerEnv } from './handler';
import type { KvLike } from './store';

export interface Env {
  SAFE_QUEUE: KvLike;
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handleSafeQueue(request, env as HandlerEnv);
  },
};
