import { Router } from 'express';
import { requireAuth } from '@parikshahub/shared';
import {
  registerController,
  loginController,
  meController,
  logoutController,
} from '../controllers/auth.controller';

export function createAuthRouter(): Router {
  const router = Router();
  router.post('/register', registerController);
  router.post('/login', loginController);
  router.get('/me', requireAuth(), meController);
  router.post('/logout', requireAuth(), logoutController);
  return router;
}
