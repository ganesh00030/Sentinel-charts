import { Router, type Request, type Response } from 'express';
import { verifyAccessToken } from '../auth/authService.ts';
import type { AppDatabase } from '../db/database.ts';
import type { DeskStore } from '../db/deskStore.ts';
import type { MultiVenueMarketService } from '../market/multiVenueData.ts';
import { handleMcpJsonRpc } from '../mcp/sentinelMcpServer.ts';

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    const token = header.slice(7).trim();
    return token || null;
  }
  return null;
}

export function createMcpRouter(deps: {
  db: AppDatabase;
  deskStore: DeskStore;
  multiVenue: MultiVenueMarketService;
  getOpenPositionsCount: (userId: string) => number;
}): Router {
  const router = Router();

  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Streamable HTTP JSON-RPC 2.0 MCP endpoint (read-only tools only, scoped to owner userId)
  router.post('/', async (req: Request, res: Response) => {
    const token = extractBearer(req);
    if (!token) {
      res.status(401).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32001, message: 'Authorization Bearer token required.' },
      });
      return;
    }

    let userId: string | null = null;

    if (token.startsWith('snt_mcp_')) {
      const verified = deps.deskStore.verifyMcpToken(token);
      if (verified) userId = verified.userId;
    } else {
      const claims = verifyAccessToken(token);
      if (claims?.sub && claims.scope === 'full') {
        const user = deps.db.findUserById(claims.sub);
        if (user && (user.tokenVersion ?? 0) === (claims.tv ?? 0)) {
          userId = user.id;
        }
      }
    }

    if (!userId) {
      res.status(401).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32001, message: 'Invalid or revoked MCP token.' },
      });
      return;
    }

    try {
      const response = await handleMcpJsonRpc(req.body, {
        userId,
        deskStore: deps.deskStore,
        multiVenue: deps.multiVenue,
        getOpenPositionsCount: deps.getOpenPositionsCount,
      });
      res.json(response);
    } catch (err) {
      res.status(500).json({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : 'Internal MCP server error',
        },
      });
    }
  });

  return router;
}
