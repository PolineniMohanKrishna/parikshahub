import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import {
  writeOutboxEvent,
  EventTypes,
  QueueNames,
  getBroker,
  getObjectStore,
  now as clockNow,
  generateId,
  logInfo,
} from '@parikshahub/shared';
import { getApplicationsDb } from '../db';
import { HttpError } from './auth.service';

const SERVICE_NAME = 'applications-service';

export interface SeatAssignmentEventPayload {
  examId: string;
  applicationId: string;
  userId: string;
  fullName: string;
  photoKey: string;
  centreId: string;
  centreName: string;
  district: string;
  shiftId: string;
  shiftLabel: string;
  seatNumber: number;
  isGroundFloor: boolean;
  hasScribe: boolean;
  allocationVersion: number;
  reason?: string;
}

/**
 * Marks all active admit cards for an application as INVALIDATED and records an
 * outbox event per invalidated card inside the caller's transaction.
 */
export async function invalidateActiveAdmitCards(
  tx: any,
  params: {
    applicationId: string;
    userId: string;
    reason: string;
    traceId: string;
    occurredAt: Date;
  }
) {
  const activeCards = await tx.admitCard.findMany({
    where: {
      applicationId: params.applicationId,
      status: { in: ['QUEUED', 'GENERATING', 'ISSUED'] },
    },
    orderBy: { version: 'desc' },
  });

  if (activeCards.length === 0) return activeCards;

  await tx.admitCard.updateMany({
    where: {
      applicationId: params.applicationId,
      status: { in: ['QUEUED', 'GENERATING', 'ISSUED'] },
    },
    data: { status: 'INVALIDATED', invalidatedReason: params.reason },
  });

  for (const old of activeCards) {
    await writeOutboxEvent(
      tx,
      {
        eventType: EventTypes.ADMIT_CARD_INVALIDATED,
        traceId: params.traceId,
        producer: SERVICE_NAME,
        aggregateId: old.id,
        payload: {
          admitCardId: old.id,
          candidateId: params.userId,
          applicationId: params.applicationId,
          qrToken: old.qrToken,
          version: old.version,
          reason: params.reason,
        },
      },
      params.occurredAt
    );
  }

  return activeCards;
}

export class AdmitCardService {
  private readonly db = getApplicationsDb();

  async handleSeatAssignment(
    payload: SeatAssignmentEventPayload,
    isPriorityReissue: boolean,
    traceId: string
  ) {
    const effectiveNow = await clockNow();

    const createdCard = await this.db.$transaction(async (tx) => {
      const appRow = await tx.application.findUnique({ where: { id: payload.applicationId } });
      if (!appRow) return null;

      await invalidateActiveAdmitCards(tx, {
        applicationId: payload.applicationId,
        userId: payload.userId,
        reason: payload.reason || 'REALLOCATED',
        traceId,
        occurredAt: effectiveNow,
      });

      const maxAgg = await tx.admitCard.aggregate({
        where: { applicationId: payload.applicationId },
        _max: { version: true },
      });
      const nextVersion = (maxAgg._max.version || 0) + 1;

      await tx.application.update({
        where: { id: payload.applicationId },
        data: { status: 'ALLOCATED' },
      });

      const card = await tx.admitCard.create({
        data: {
          applicationId: payload.applicationId,
          userId: payload.userId,
          examId: payload.examId,
          version: nextVersion,
          qrToken: generateId('qr'),
          centreId: payload.centreId,
          centreName: payload.centreName,
          district: payload.district,
          shiftId: payload.shiftId,
          shiftLabel: payload.shiftLabel,
          seatNumber: payload.seatNumber,
          isGroundFloor: payload.isGroundFloor,
          hasScribe: payload.hasScribe,
          photoKey: appRow.photoKey,
          status: 'QUEUED',
        },
      });

      return card;
    });

    if (!createdCard) return null;

    const queue = isPriorityReissue ? QueueNames.ADMIT_CARD_PRIORITY : QueueNames.ADMIT_CARD_BULK;
    await getBroker().enqueue(
      queue,
      {
        admitCardId: createdCard.id,
        applicationId: createdCard.applicationId,
        userId: createdCard.userId,
        version: createdCard.version,
      },
      { priority: isPriorityReissue ? 'high' : 'normal', traceId }
    );

    return createdCard;
  }

  async generateAdmitCardPdf(admitCardId: string, traceId: string): Promise<{ generated: boolean }> {
    // Claim card atomically so crashed workers can retry QUEUED/GENERATING without duplicating ISSUED
    const claimed = await this.db.admitCard.updateMany({
      where: {
        id: admitCardId,
        status: { in: ['QUEUED', 'GENERATING'] },
      },
      data: { status: 'GENERATING' },
    });
    if (claimed.count === 0) {
      return { generated: false };
    }

    const card = await this.db.admitCard.findUniqueOrThrow({
      where: { id: admitCardId },
      include: {
        application: {
          include: {
            user: true,
            exam: true,
          },
        },
      },
    });

    const verifyPayload = JSON.stringify({
      qrToken: card.qrToken,
      examId: card.examId,
      version: card.version,
      centreId: card.centreId,
      seatNumber: card.seatNumber,
    });
    const qrBuffer = await QRCode.toBuffer(verifyPayload, { width: 140, margin: 1 });
    const photoBuf = await getObjectStore().getObject(card.photoKey);

    const pdfBuffer = await buildPdfBuffer({
      examTitle: card.application.exam.title,
      candidateName: card.application.user.fullName,
      dob: card.application.user.dob,
      applicationId: card.applicationId,
      version: card.version,
      centreName: card.centreName,
      district: card.district,
      shiftLabel: card.shiftLabel,
      seatNumber: card.seatNumber,
      isGroundFloor: card.isGroundFloor,
      hasScribe: card.hasScribe,
      qrToken: card.qrToken,
      qrBuffer,
      photoBuf,
    });

    const pdfKey = `admit-cards/${card.examId}/${card.userId}/v${card.version}.pdf`;
    await getObjectStore().putObject(pdfKey, pdfBuffer, 'application/pdf');

    const effectiveNow = await clockNow();
    const updated = await this.db.$transaction(async (tx) => {
      const res = await tx.admitCard.updateMany({
        where: { id: card.id, status: 'GENERATING' },
        data: { status: 'ISSUED', pdfKey, issuedAt: effectiveNow },
      });
      if (res.count === 0) {
        // Card was invalidated mid-generation by photo update or centre cancellation
        return false;
      }

      await writeOutboxEvent(
        tx,
        {
          eventType: EventTypes.ADMIT_CARD_ISSUED,
          traceId,
          producer: SERVICE_NAME,
          aggregateId: card.id,
          payload: {
            admitCardId: card.id,
            applicationId: card.applicationId,
            candidateId: card.userId,
            examId: card.examId,
            version: card.version,
            qrToken: card.qrToken,
            centreId: card.centreId,
            centreName: card.centreName,
            district: card.district,
            shiftId: card.shiftId,
            shiftLabel: card.shiftLabel,
            seatNumber: card.seatNumber,
            isGroundFloor: card.isGroundFloor,
            hasScribe: card.hasScribe,
            pdfKey,
            issuedAt: effectiveNow.toISOString(),
          },
        },
        effectiveNow
      );
      return true;
    });

    if (updated) {
      logInfo(SERVICE_NAME, traceId, 'Admit card PDF issued', {
        admitCardId: card.id,
        version: card.version,
        pdfKey,
      });
    }
    return { generated: updated };
  }

  /**
   * Re-enqueues QUEUED/stale GENERATING cards older than minAgeMs whose broker jobs
   * may have been purged/lost so candidates never get stuck indefinitely in QUEUED.
   */
  async requeueOrphanedCards(minAgeMs = 5000, traceId = 'worker-recovery'): Promise<number> {
    const cutoff = new Date(Date.now() - minAgeMs);
    const stuck = await this.db.admitCard.findMany({
      where: {
        status: { in: ['QUEUED', 'GENERATING'] },
        updatedAt: { lt: cutoff },
      },
    });
    if (stuck.length === 0) return 0;

    const broker = getBroker();
    let requeued = 0;
    for (const card of stuck) {
      await broker.enqueue(
        QueueNames.ADMIT_CARD_PRIORITY,
        {
          admitCardId: card.id,
          applicationId: card.applicationId,
          userId: card.userId,
          version: card.version,
        },
        { priority: 'high', traceId }
      );
      requeued++;
    }
    return requeued;
  }

  async getMine(userId: string) {
    return this.db.admitCard.findMany({
      where: { userId },
      orderBy: [{ examId: 'asc' }, { version: 'desc' }],
    });
  }

  async getPdf(admitCardId: string, requesterId: string, requesterRole: string) {
    const card = await this.db.admitCard.findUnique({ where: { id: admitCardId } });
    if (!card) {
      throw new HttpError(404, 'Admit card not found');
    }
    if (requesterRole !== 'ADMIN' && card.userId !== requesterId) {
      throw new HttpError(403, 'Forbidden: cannot download another candidate admit card');
    }
    if (card.status === 'INVALIDATED') {
      throw new HttpError(410, `Admit card invalidated (${card.invalidatedReason || 'SUPERSEDED'})`);
    }
    if (card.status !== 'ISSUED' || !card.pdfKey) {
      throw new HttpError(409, `Admit card not ready yet (current status: ${card.status})`);
    }
    const buf = await getObjectStore().getObject(card.pdfKey);
    if (!buf) {
      throw new HttpError(404, 'Admit card PDF missing in object storage');
    }
    return { card, buf };
  }

  // Invariant 8: Public QR check returns non-PII validity; superseded cards show invalid everywhere
  async verifyQr(qrToken: string) {
    const card = await this.db.admitCard.findUnique({
      where: { qrToken },
      select: {
        qrToken: true,
        examId: true,
        version: true,
        status: true,
        invalidatedReason: true,
        centreId: true,
        centreName: true,
        district: true,
        shiftId: true,
        shiftLabel: true,
        seatNumber: true,
        isGroundFloor: true,
        hasScribe: true,
        issuedAt: true,
      },
    });
    if (!card) {
      return { valid: false, status: 'UNKNOWN', reason: 'QR_NOT_FOUND' };
    }
    const valid = card.status === 'ISSUED';
    return {
      valid,
      status: card.status,
      version: card.version,
      examId: card.examId,
      centreId: card.centreId,
      centreName: card.centreName,
      district: card.district,
      shiftId: card.shiftId,
      shiftLabel: card.shiftLabel,
      seatNumber: card.seatNumber,
      isGroundFloor: card.isGroundFloor,
      hasScribe: card.hasScribe,
      invalidatedReason: card.invalidatedReason,
      issuedAt: card.issuedAt,
    };
  }
}

function buildPdfBuffer(data: {
  examTitle: string;
  candidateName: string;
  dob: string;
  applicationId: string;
  version: number;
  centreName: string;
  district: string;
  shiftLabel: string;
  seatNumber: number;
  isGroundFloor: boolean;
  hasScribe: boolean;
  qrToken: string;
  qrBuffer: Buffer;
  photoBuf: Buffer | null;
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fontSize(18).text('SAPTAGIRI STATE RECRUITMENT BOARD', { align: 'center' });
    doc.fontSize(13).text('ADMIT CARD — OFFICIAL E-CALL LETTER', { align: 'center' });
    doc.moveDown(0.5);
    doc.fontSize(11).text(`Examination: ${data.examTitle}`);
    doc.text(`Admit Card Version: v${data.version}`);
    doc.text(`QR Token: ${data.qrToken}`);
    doc.moveDown(0.8);

    doc.fontSize(12).text('Candidate Details', { underline: true });
    doc.fontSize(10).text(`Name: ${data.candidateName}`);
    doc.text(`Date of Birth: ${data.dob}`);
    doc.text(`Application ID: ${data.applicationId}`);
    doc.moveDown(0.8);

    doc.fontSize(12).text('Examination Centre & Seat', { underline: true });
    doc.fontSize(10).text(`Centre: ${data.centreName} (${data.district})`);
    doc.text(`Shift: ${data.shiftLabel}`);
    doc.text(`Seat Number: ${data.seatNumber}`);
    doc.text(`Ground-Floor Accommodation: ${data.isGroundFloor ? 'YES' : 'NO'}`);
    doc.text(`Scribe Permitted: ${data.hasScribe ? 'YES' : 'NO'}`);
    doc.moveDown(1);

    doc.image(data.qrBuffer, 40, doc.y, { width: 110 });
    if (data.photoBuf) {
      try {
        doc.image(data.photoBuf, 420, doc.y, { width: 95, height: 110 });
      } catch {
        doc.rect(420, doc.y, 95, 110).stroke();
      }
    }

    doc.end();
  });
}
