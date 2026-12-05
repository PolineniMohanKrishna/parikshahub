import { getConfig, logInfo } from '@parikshahub/shared';
import { SimHttpError } from './payment-gateway.service';
import { HubUploadDto } from '../dto/simulators.dto';

const SERVICE_NAME = 'simulators-service';

export class ScanningHubSimService {
  /**
   * Simulates a district scanning hub uploading batches of OMR sheet images over noisy links.
   * Supports breaking halfway (`failAfterCount`), clean resume (`resumeFromIndex`), duplicate batch
   * replays (`duplicateUpload`), unreadable OMR sheets, and corrupt image injection.
   */
  async uploadBatch(dto: HubUploadDto, authorization: string | undefined, traceId: string) {
    const cfg = getConfig();
    const startIdx = dto.resumeFromIndex ?? 0;
    const slice = dto.entries.slice(startIdx);
    const unreadableSet = new Set(dto.unreadableIndices || []);
    const corruptSet = new Set(dto.corruptIndices || []);

    const toPayloadItem = (
      entry: { applicationId: string; shiftId: string; responses?: string[] },
      absoluteIndex: number
    ) => {
      const isCorrupt = corruptSet.has(absoluteIndex);
      const isUnreadable = unreadableSet.has(absoluteIndex);
      const rawBytes = isCorrupt
        ? Buffer.from(`CORRUPT_OMR_HEADER_${entry.applicationId}`, 'utf8')
        : Buffer.from(`OMR_PNG_VALID_V1:${dto.examId}:${entry.applicationId}`, 'utf8');
      return {
        applicationId: entry.applicationId,
        shiftId: entry.shiftId,
        responses: entry.responses || [],
        imageBase64: rawBytes.toString('base64'),
        unreadable: isUnreadable,
        corrupt: isCorrupt,
      };
    };

    if (dto.failAfterCount !== undefined && dto.failAfterCount > 0 && dto.failAfterCount < slice.length) {
      const partialItems = slice
        .slice(0, dto.failAfterCount)
        .map((e, i) => toPayloadItem(e, startIdx + i));

      await this.postIngestChunk(
        cfg.urls.scoring,
        {
          examId: dto.examId,
          hubId: dto.hubId,
          batchId: dto.batchId,
          expectedCount: dto.entries.length,
          items: partialItems,
          isFinalChunk: false,
        },
        authorization,
        traceId
      );

      logInfo(SERVICE_NAME, traceId, 'Simulated scanning hub mid-batch network drop', {
        batchId: dto.batchId,
        uploadedBeforeDrop: partialItems.length,
        resumeFromIndex: startIdx + dto.failAfterCount,
      });

      return {
        partialFailure: true,
        batchId: dto.batchId,
        uploadedSoFar: startIdx + dto.failAfterCount,
        resumeFromIndex: startIdx + dto.failAfterCount,
        message: 'Simulated network break mid-batch; resume with resumeFromIndex',
      };
    }

    const items = slice.map((e, i) => toPayloadItem(e, startIdx + i));
    const firstResult = await this.postIngestChunk(
      cfg.urls.scoring,
      {
        examId: dto.examId,
        hubId: dto.hubId,
        batchId: dto.batchId,
        expectedCount: dto.entries.length,
        items,
        isFinalChunk: true,
      },
      authorization,
      traceId
    );

    let duplicateResult: unknown = null;
    if (dto.duplicateUpload) {
      duplicateResult = await this.postIngestChunk(
        cfg.urls.scoring,
        {
          examId: dto.examId,
          hubId: dto.hubId,
          batchId: dto.batchId,
          expectedCount: dto.entries.length,
          items,
          isFinalChunk: true,
        },
        authorization,
        traceId
      );
    }

    return {
      partialFailure: false,
      batchId: dto.batchId,
      ingest: firstResult,
      ...(duplicateResult ? { duplicateReplay: duplicateResult } : {}),
    };
  }

  private async postIngestChunk(
    scoringUrl: string,
    payload: unknown,
    authorization: string | undefined,
    traceId: string
  ) {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'x-trace-id': traceId,
    };
    if (authorization) headers['authorization'] = authorization;

    const resp = await fetch(`${scoringUrl}/scoring/batches/ingest`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    if (!resp.ok) {
      const text = await resp.text();
      throw new SimHttpError(resp.status, `Scoring ingest failed: ${text}`);
    }
    return resp.json();
  }
}
