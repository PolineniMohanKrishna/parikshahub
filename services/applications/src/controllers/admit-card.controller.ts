import { Request, Response, NextFunction } from 'express';
import { AdmitCardService } from '../services/admit-card.service';

const admitCardService = new AdmitCardService();

export async function myAdmitCardsController(req: Request, res: Response, next: NextFunction) {
  try {
    const admitCards = await admitCardService.getMine(req.user!.sub);
    res.json({ admitCards, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function downloadAdmitCardPdfController(req: Request, res: Response, next: NextFunction) {
  try {
    const { card, buf } = await admitCardService.getPdf(
      String(req.params.id),
      req.user!.sub,
      req.user!.role
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="admit-card-v${card.version}.pdf"`);
    res.send(buf);
  } catch (err) {
    next(err);
  }
}

export async function verifyQrController(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await admitCardService.verifyQr(String(req.params.qrToken));
    res.json({ ...result, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}
