import {
  hashPassword,
  verifyPassword,
  signToken,
  revokeTokenId,
  logInfo,
} from '@parikshahub/shared';
import { getApplicationsDb } from '../db';
import { RegisterDto, LoginDto } from '../dto/auth.dto';

export class HttpError extends Error {
  constructor(public readonly statusCode: number, message: string) {
    super(message);
    this.name = 'HttpError';
  }
}

export class AuthService {
  private readonly db = getApplicationsDb();

  async register(dto: RegisterDto, traceId: string) {
    const email = dto.email.toLowerCase();
    const existing = await this.db.user.findUnique({ where: { email } });
    if (existing) {
      throw new HttpError(409, 'Email already registered');
    }

    const user = await this.db.user.create({
      data: {
        email,
        passwordHash: hashPassword(dto.password),
        fullName: dto.fullName,
        phone: dto.phone,
        dob: dto.dob,
        role: dto.role ?? 'CANDIDATE',
        departmentId: dto.departmentId,
        hubId: dto.hubId,
      },
    });

    const token = signToken({
      sub: user.id,
      email: user.email,
      role: user.role,
      departmentId: user.departmentId ?? undefined,
      hubId: user.hubId ?? undefined,
    });

    logInfo('applications-service', traceId, 'User registered', { userId: user.id, role: user.role });

    return {
      token,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        dob: user.dob,
        phone: user.phone,
      },
    };
  }

  async login(dto: LoginDto, traceId: string) {
    const user = await this.db.user.findUnique({
      where: { email: dto.email.toLowerCase() },
    });
    if (!user || !verifyPassword(dto.password, user.passwordHash)) {
      throw new HttpError(401, 'Invalid credentials');
    }

    const token = signToken({
      sub: user.id,
      email: user.email,
      role: user.role,
      departmentId: user.departmentId ?? undefined,
      hubId: user.hubId ?? undefined,
    });

    logInfo('applications-service', traceId, 'User logged in', { userId: user.id, role: user.role });

    return {
      token,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        departmentId: user.departmentId,
        hubId: user.hubId,
      },
    };
  }

  async getProfile(userId: string) {
    const user = await this.db.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        phone: true,
        dob: true,
        role: true,
        departmentId: true,
        hubId: true,
      },
    });
    if (!user) {
      throw new HttpError(404, 'User not found');
    }
    return user;
  }

  logout(userId: string, jti: string | undefined, traceId: string) {
    revokeTokenId(jti);
    logInfo('applications-service', traceId, 'User logged out', { userId });
    return { ok: true };
  }
}
