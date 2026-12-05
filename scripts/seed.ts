import { hashPassword } from '@parikshahub/shared';
import { getApplicationsDb } from '../services/applications/src/db';

const DEMO_PASSWORD = 'Password123!';

async function main() {
  const db = getApplicationsDb();

  const users = [
    {
      email: 'admin@pariksha.gov',
      fullName: 'Controller Admin',
      phone: '9999900001',
      dob: '1980-01-01',
      role: 'ADMIN' as const,
    },
    {
      email: 'candidate@pariksha.gov',
      fullName: 'Asha Devi',
      phone: '9999900002',
      dob: '2001-05-14',
      role: 'CANDIDATE' as const,
    },
    {
      email: 'candidate2@pariksha.gov',
      fullName: 'Ravi Kumar',
      phone: '9999900003',
      dob: '2000-03-20',
      role: 'CANDIDATE' as const,
    },
    {
      email: 'expert@pariksha.gov',
      fullName: 'Dr. S. Rao (Subject Expert)',
      phone: '9999900004',
      dob: '1975-08-12',
      role: 'SUBJECT_EXPERT' as const,
    },
    {
      email: 'reviewer@pariksha.gov',
      fullName: 'Meena Kumari (Reviewer)',
      phone: '9999900005',
      dob: '1988-11-05',
      role: 'REVIEWER' as const,
    },
    {
      email: 'dept.pwd@pariksha.gov',
      fullName: 'Public Works Department',
      phone: '9999900006',
      dob: '1985-04-10',
      role: 'DEPARTMENT' as const,
      departmentId: 'DEPT-PWD',
    },
    {
      email: 'hub01@pariksha.gov',
      fullName: 'District Hub D01',
      phone: '9999900007',
      dob: '1990-02-18',
      role: 'HUB' as const,
      hubId: 'HUB-01',
    },
  ];

  for (const u of users) {
    await db.user.upsert({
      where: { email: u.email },
      create: {
        email: u.email,
        passwordHash: hashPassword(DEMO_PASSWORD),
        fullName: u.fullName,
        phone: u.phone,
        dob: u.dob,
        role: u.role,
        departmentId: u.departmentId,
        hubId: u.hubId,
      },
      update: {},
    });
  }

  const defaultExams = [
    { title: 'Saptagiri Combined Recruitment Exam 2026', feeAmount: 500 },
    { title: 'Saptagiri Junior Engineer Recruitment 2026', feeAmount: 500 },
    { title: 'Saptagiri Secretariat Assistant Exam 2026', feeAmount: 500 },
  ];

  for (const ex of defaultExams) {
    const existingExam = await db.exam.findFirst({ where: { title: ex.title } });
    if (!existingExam) {
      await db.exam.create({
        data: {
          title: ex.title,
          feeAmount: ex.feeAmount,
          status: 'OPEN',
        },
      });
    }
  }

  console.log('Seeded demo logins (password: Password123!) and 3 default exams.');
  await db.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
