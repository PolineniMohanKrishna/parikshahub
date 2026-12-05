import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeResultDomainEvent } from '../../packages/shared/src/events';

describe('Scenario 17: Event Versioning v1 and v2 Compatibility', () => {
  it('upcasts v1 flat result events and v2 summary/departmentTags result events side by side', () => {
    const v1Event = {
      eventId: 'evt_v1',
      eventType: 'result.published',
      version: 1,
      traceId: 'trc_v1',
      occurredAt: '2026-12-05T10:00:00.000Z',
      producer: 'scoring-service',
      aggregateId: 'exam-1',
      payload: {
        examId: 'exam-1',
        revision: 1,
        entries: [{ applicationId: 'app-1', userId: 'user-1', rank: 1, normalisedMarks: 142.5 }],
      },
    };

    const v2Event = {
      eventId: 'evt_v2',
      eventType: 'result.corrected',
      version: 2,
      traceId: 'trc_v2',
      occurredAt: '2026-12-05T11:00:00.000Z',
      producer: 'scoring-service',
      aggregateId: 'exam-1',
      payload: {
        examId: 'exam-1',
        revision: 2,
        normalisationVersion: 2,
        reason: 'Fixed Shift 2 mean',
        publishedAt: '2026-12-05T11:00:00.000Z',
        summary: { totalRanked: 1 },
        entries: [
          {
            applicationId: 'app-1',
            userId: 'user-1',
            rank: 1,
            rawMarks: 140,
            normalisedMarks: 144.25,
            wrongCount: 2,
            dob: '1999-01-01',
            previousMarks: 142.5,
            previousRank: 1,
            departmentTags: ['DEPT-PWD'],
          },
        ],
      },
    };

    const n1 = normalizeResultDomainEvent(v1Event);
    assert.equal(n1.schemaVersion, 1);
    assert.equal(n1.candidateCount, 1);
    assert.equal(n1.entries[0].normalisedMarks, 142.5);
    assert.equal(n1.entries[0].rawMarks, 142.5);

    const n2 = normalizeResultDomainEvent(v2Event);
    assert.equal(n2.schemaVersion, 2);
    assert.equal(n2.reason, 'Fixed Shift 2 mean');
    assert.equal(n2.entries[0].normalisedMarks, 144.25);
    assert.deepEqual(n2.entries[0].departmentTags, ['DEPT-PWD']);
  });
});
