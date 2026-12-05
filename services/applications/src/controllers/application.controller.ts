import { Request, Response, NextFunction } from 'express';
import { CreateApplicationDtoSchema, UpdatePhotoDtoSchema } from '../dto/application.dto';
import { ApplicationService } from '../services/application.service';

const applicationService = new ApplicationService();

export async function createApplicationController(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = CreateApplicationDtoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten(), traceId: req.traceId });
      return;
    }
    const application = await applicationService.create(req.user!.sub, parsed.data, req.traceId);
    res.status(201).json({ application, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function listMyApplicationsController(req: Request, res: Response, next: NextFunction) {
  try {
    const applications = await applicationService.listMine(req.user!.sub);
    res.json({ applications, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function getApplicationController(req: Request, res: Response, next: NextFunction) {
  try {
    const application = await applicationService.getById(
      String(req.params.id),
      req.user!.sub,
      req.user!.role
    );
    res.json({ application, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function getApplicationPhotoController(req: Request, res: Response, next: NextFunction) {
  try {
    const buf = await applicationService.getPhoto(
      String(req.params.id),
      req.user!.sub,
      req.user!.role
    );
    res.setHeader('Content-Type', 'image/png');
    res.send(buf);
  } catch (err) {
    next(err);
  }
}

export async function updateApplicationPhotoController(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = UpdatePhotoDtoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten(), traceId: req.traceId });
      return;
    }
    const application = await applicationService.updatePhoto(
      String(req.params.id),
      req.user!.sub,
      req.user!.role,
      parsed.data,
      req.traceId
    );
    res.json({ application, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}
