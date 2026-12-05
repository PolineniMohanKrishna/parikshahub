import { Router } from 'express';
import { getConfig } from '@parikshahub/shared';
import { proxyRequest } from '../services/proxy.service';

export function createProxyRouter(): Router {
  const cfg = getConfig();
  const router = Router();

  router.use('/auth', (req, res) => proxyRequest(req, res, cfg.urls.applications, `/auth${req.url}`));
  router.use('/exams', (req, res) => proxyRequest(req, res, cfg.urls.applications, `/exams${req.url}`));
  router.use('/applications', (req, res) => proxyRequest(req, res, cfg.urls.applications, `/applications${req.url}`));
  router.use('/payments', (req, res) => proxyRequest(req, res, cfg.urls.applications, `/payments${req.url}`));
  router.use('/admit-cards', (req, res) => proxyRequest(req, res, cfg.urls.applications, `/admit-cards${req.url}`));
  router.use('/allocation', (req, res) => proxyRequest(req, res, cfg.urls.allocation, `/allocation${req.url}`));
  router.use('/scoring', (req, res) => proxyRequest(req, res, cfg.urls.scoring, `/scoring${req.url}`));
  router.use('/notifications', (req, res) => proxyRequest(req, res, cfg.urls.notifications, `/notifications${req.url}`));
  router.use('/read', (req, res) => proxyRequest(req, res, cfg.urls.readModel, `/read${req.url}`));
  router.use('/sim', (req, res) => proxyRequest(req, res, cfg.urls.simulators, `/sim${req.url}`));

  return router;
}
