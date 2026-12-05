import { hashPassword, SAPTAGIRI_DISTRICTS } from '@parikshahub/shared';
import { getApplicationsDb } from '../services/applications/src/db';
import { getAllocationDb } from '../services/allocation/src/db';
import { getScoringDb } from '../services/scoring/src/db';

const DEMO_PASSWORD = 'Password123!';

async function main() {
  const appDb = getApplicationsDb();
  const allocDb = getAllocationDb();
  const scoringDb = getScoringDb();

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
    await appDb.user.upsert({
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

  const examIds: string[] = [];
  for (const ex of defaultExams) {
    let exam = await appDb.exam.findFirst({ where: { title: ex.title } });
    if (!exam) {
      exam = await appDb.exam.create({
        data: { title: ex.title, feeAmount: ex.feeAmount, status: 'OPEN' },
      });
    }
    examIds.push(exam.id);
  }

  // Seed 30 centres across Saptagiri State (200-1200 seat range, >= 10% ground floor)
  for (let i = 0; i < SAPTAGIRI_DISTRICTS.length; i++) {
    const d = SAPTAGIRI_DISTRICTS[i];
    const ctrId = `CTR-${d.code}-01`;
    const capacity = 300 + (i % 5) * 150;
    const gfCap = Math.floor(capacity * 0.2);
    await allocDb.centre.upsert({
      where: { id: ctrId },
      create: {
        id: ctrId,
        name: `${d.name} Govt Polytechnic Centre`,
        district: d.code,
        totalCapacity: capacity,
        groundFloorCapacity: gfCap,
        active: true,
      },
      update: {},
    });
  }

  // Seed 3 shifts over 2 days for each exam
  const shiftTemplates = [
    { suffix: 'S1', label: 'Day 1 - Morning Shift (09:30 AM)', day: 1, shiftOrder: 1 },
    { suffix: 'S2', label: 'Day 1 - Afternoon Shift (02:30 PM)', day: 1, shiftOrder: 2 },
    { suffix: 'S3', label: 'Day 2 - Morning Shift (09:30 AM)', day: 2, shiftOrder: 1 },
  ];
  for (const examId of examIds) {
    for (const s of shiftTemplates) {
      const id = `${examId}-${s.suffix}`;
      await allocDb.shift.upsert({
        where: { id },
        create: {
          id,
          examId,
          label: s.label,
          day: s.day,
          shiftOrder: s.shiftOrder,
        },
        update: {},
      });
      await scoringDb.scoringShift.upsert({
        where: { id },
        create: {
          id,
          examId,
          label: s.label,
          day: s.day,
          shiftOrder: s.shiftOrder,
        },
        update: {},
      });
    }
  }

  // Sync any already-submitted applications into allocation CandidateEligibility
  const submittedApps = await appDb.application.findMany({
    where: { status: { in: ['SUBMITTED', 'ALLOCATED'] } },
    include: { user: true },
  });
  for (const app of submittedApps) {
    await allocDb.candidateEligibility.upsert({
      where: { applicationId: app.id },
      create: {
        applicationId: app.id,
        userId: app.userId,
        examId: app.examId,
        fullName: app.user.fullName,
        districtPref1: app.districtPref1,
        districtPref2: app.districtPref2,
        districtPref3: app.districtPref3,
        needsGroundFloor: app.needsGroundFloor,
        needsScribe: app.needsScribe,
        photoKey: app.photoKey,
        appliedAt: app.appliedAt,
        eligible: true,
      },
      update: { photoKey: app.photoKey },
    });
    await scoringDb.scoringCandidate.upsert({
      where: { applicationId: app.id },
      create: {
        applicationId: app.id,
        userId: app.userId,
        examId: app.examId,
        fullName: app.user.fullName,
        dob: app.user.dob,
      },
      update: { dob: app.user.dob },
    });
  }

  console.log('Seeded demo logins (Password123!), 3 exams, 30 centres, and 3 shifts per exam.');
  await scoringDb.$disconnect();
  await allocDb.$disconnect();
  await appDb.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
