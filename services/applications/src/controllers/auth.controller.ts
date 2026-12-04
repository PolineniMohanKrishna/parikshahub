import { Request, Response, NextFunction } from 'express';
import { RegisterDtoSchema, LoginDtoSchema } from '../dto/auth.dto';
import { AuthService } from '../services/auth.service';

const authService = new AuthService();

export async function registerController(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = RegisterDtoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten(), traceId: req.traceId });
      return;
    }
    const result = await authService.register(parsed.data, req.traceId);
    res.status(201).json({ ...result, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function loginController(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = LoginDtoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten(), traceId: req.traceId });
      return;
    }
    const result = await authService.login(parsed.data, req.traceId);
    res.json({ ...result, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function meController(req: Request, res: Response, next: NextFunction) {
  try {
    const user = await authService.getProfile(req.user!.sub);
    res.json({ user, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export function logoutController(req: Request, res: Response) {
  const result = authService.logout(req.user!.sub, req.user?.jti, req.traceId);
  res.json({ ...result, traceId: req.traceId });
}
