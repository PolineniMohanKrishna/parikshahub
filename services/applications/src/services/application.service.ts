import { getObjectStore, logInfo } from '@parikshahub/shared';
import { getApplicationsDb } from '../db';
import { CreateApplicationDto, UpdatePhotoDto } from '../dto/application.dto';
import { HttpError } from './auth.service';

const SERVICE_NAME = 'applications-service';

export class ApplicationService {
  private readonly db = getApplicationsDb();

  async create(userId: string, dto: CreateApplicationDto, traceId: string) {
    const exam = await this.db.exam.findUnique({ where: { id: dto.examId } });
    if (!exam) {
      throw new HttpError(404, 'Exam not found');
    }

    const existing = await this.db.application.findUnique({
      where: { userId_examId: { userId, examId: dto.examId } },
    });
    if (existing) {
      throw new HttpError(409, 'Application already exists for this exam');
    }

    const photoKey = `photos/${dto.examId}/${userId}/v1.png`;
    const photoBuf = dto.photoBase64
      ? Buffer.from(dto.photoBase64, 'base64')
      : Buffer.from(`PHOTO-${userId}-v1`, 'utf8');
    await getObjectStore().putObject(photoKey, photoBuf, 'image/png');

    const initialStatus = dto.feeWaiver ? 'SUBMITTED' : 'PENDING_PAYMENT';
    const application = await this.db.application.create({
      data: {
        userId,
        examId: dto.examId,
        districtPref1: dto.districtPref1,
        districtPref2: dto.districtPref2,
        districtPref3: dto.districtPref3,
        needsGroundFloor: dto.needsGroundFloor,
        needsScribe: dto.needsScribe,
        feeWaiver: dto.feeWaiver,
        photoKey,
        photoVersion: 1,
        status: initialStatus,
        appliedAt: new Date(),
      },
      include: { exam: true },
    });

    logInfo(SERVICE_NAME, traceId, 'Application created', {
      applicationId: application.id,
      status: application.status,
    });
    return application;
  }

  async listMine(userId: string) {
    return this.db.application.findMany({
      where: { userId },
      include: { exam: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getById(id: string, requesterId: string, requesterRole: string) {
    const application = await this.db.application.findUnique({
      where: { id },
      include: {
        user: { select: { id: true, fullName: true, email: true, phone: true, dob: true } },
        exam: true,
      },
    });
    if (!application) {
      throw new HttpError(404, 'Application not found');
    }
    if (requesterRole !== 'ADMIN' && application.userId !== requesterId) {
      throw new HttpError(403, 'Forbidden: cannot access another candidate application');
    }
    return application;
  }

  async getPhoto(id: string, requesterId: string, requesterRole: string): Promise<Buffer> {
    const application = await this.db.application.findUnique({ where: { id } });
    if (!application) {
      throw new HttpError(404, 'Application not found');
    }
    if (requesterRole !== 'ADMIN' && application.userId !== requesterId) {
      throw new HttpError(403, 'Forbidden: cannot access another candidate photo');
    }
    const buf = await getObjectStore().getObject(application.photoKey);
    if (!buf) {
      throw new HttpError(404, 'Photo object missing');
    }
    return buf;
  }

  async updatePhoto(
    id: string,
    requesterId: string,
    requesterRole: string,
    dto: UpdatePhotoDto,
    traceId: string
  ) {
    const application = await this.db.application.findUnique({ where: { id } });
    if (!application) {
      throw new HttpError(404, 'Application not found');
    }
    if (requesterRole !== 'ADMIN' && application.userId !== requesterId) {
      throw new HttpError(403, 'Forbidden');
    }

    const nextPhotoVersion = application.photoVersion + 1;
    const newPhotoKey = `photos/${application.examId}/${application.userId}/v${nextPhotoVersion}.png`;
    await getObjectStore().putObject(newPhotoKey, Buffer.from(dto.photoBase64, 'base64'), 'image/png');

    const updated = await this.db.application.update({
      where: { id: application.id },
      data: { photoKey: newPhotoKey, photoVersion: nextPhotoVersion },
      include: { exam: true },
    });

    logInfo(SERVICE_NAME, traceId, 'Application photo updated', {
      applicationId: updated.id,
      photoVersion: nextPhotoVersion,
    });
    return updated;
  }
}
