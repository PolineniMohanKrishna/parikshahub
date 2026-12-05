import { getApplicationsDb } from '../db';
import { CreateExamDto } from '../dto/exam.dto';

export class ExamService {
  private readonly db = getApplicationsDb();

  async create(dto: CreateExamDto) {
    return this.db.exam.create({
      data: {
        ...(dto.id ? { id: dto.id } : {}),
        title: dto.title,
        feeAmount: dto.feeAmount,
        scheduledPublishAt: dto.scheduledPublishAt ? new Date(dto.scheduledPublishAt) : null,
      },
    });
  }

  async list() {
    return this.db.exam.findMany({ orderBy: { createdAt: 'desc' } });
  }
}
