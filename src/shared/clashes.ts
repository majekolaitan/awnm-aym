import { CLASH_LOOKAHEAD_DAYS, UNIT_LEVEL_LABELS } from './constants';
import { buildUnitMap, getUnitRelation } from './permissions';
import { expand } from './recurrence';
import type { ClashItem, ClashSummary, EventOccurrence, PublicEvent, Unit } from './types';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function pluraliseLevel(levelLabel: string, count: number): string {
  const lower = levelLabel.toLowerCase();
  if (count === 1) return lower;
  if (lower.endsWith('ch')) return `${lower}es`;
  return `${lower}s`;
}

function buildBelowSummary(below: ClashItem[]): {
  programmeCount: number;
  unitCount: number;
  label: string;
} {
  if (below.length === 0) {
    return { programmeCount: 0, unitCount: 0, label: '' };
  }
  const uniqueUnits = new Map<string, string>();
  const uniqueProgrammes = new Set<string>();
  for (const item of below) {
    uniqueUnits.set(item.unitId, item.unitLevel);
    uniqueProgrammes.add(item.eventId);
  }

  const progCount = uniqueProgrammes.size;
  const unitCount = uniqueUnits.size;
  const levels = new Set(uniqueUnits.values());
  const unitWord =
    levels.size === 1
      ? pluraliseLevel(UNIT_LEVEL_LABELS[below[0]?.unitLevel ?? 'church'], unitCount)
      : unitCount === 1
        ? 'unit'
        : 'units';
  const progWord = progCount === 1 ? 'programme' : 'programmes';

  return {
    programmeCount: progCount,
    unitCount,
    label: `${progCount} ${progWord} in ${unitCount} ${unitWord}`,
  };
}

export function occurrencesOverlap(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
): boolean {
  return aStart < bEnd && bStart < aEnd;
}

/**
 * Shared clash detector run on both device (before publish) and server (after publish).
 * Checks published events only, ignoring drafts, hidden, cancelled and the event itself.
 */
export function findClashes(opts: {
  candidate: PublicEvent;
  candidateOccurrenceOnly?: EventOccurrence;
  existingEvents: ReadonlyArray<PublicEvent>;
  units: ReadonlyArray<Unit>;
  fromMs: number;
}): ClashSummary {
  const unitMap = buildUnitMap(opts.units);
  const windowEndMs = opts.fromMs + CLASH_LOOKAHEAD_DAYS * MS_PER_DAY;

  const candidateOccurrences: EventOccurrence[] = opts.candidateOccurrenceOnly
    ? [opts.candidateOccurrenceOnly]
    : expand(opts.candidate, opts.candidate.exceptions, opts.fromMs, windowEndMs).filter(
        (o) => !o.cancelled,
      );

  if (candidateOccurrences.length === 0) {
    return {
      direct: [],
      below: [],
      belowProgrammeCount: 0,
      belowUnitCount: 0,
      belowSummaryLabel: '',
    };
  }

  const minStart = Math.min(...candidateOccurrences.map((o) => o.startAt));
  const maxEnd = Math.max(...candidateOccurrences.map((o) => o.endAt));

  const directMap = new Map<string, ClashItem>();
  const belowMap = new Map<string, ClashItem>();

  for (const existing of opts.existingEvents) {
    if (existing.id === opts.candidate.id) continue;
    if (existing.status !== 'published') continue;

    const relation = getUnitRelation(opts.candidate.unitId, existing.unitId, unitMap);
    if (relation === 'unrelated') continue;

    const existingUnit = unitMap.get(existing.unitId);
    if (!existingUnit) continue;

    const existingOccs = expand(existing, existing.exceptions, minStart, maxEnd).filter(
      (o) => !o.cancelled,
    );

    for (const cOcc of candidateOccurrences) {
      for (const eOcc of existingOccs) {
        if (!occurrencesOverlap(cOcc.startAt, cOcc.endAt, eOcc.startAt, eOcc.endAt)) continue;

        const key = `${eOcc.eventId}:${eOcc.occurrenceKey}`;
        const clash: ClashItem = {
          eventId: eOcc.eventId,
          familyId: eOcc.familyId,
          code: eOcc.code,
          slug: eOcc.slug,
          title: eOcc.title,
          unitId: eOcc.unitId,
          unitName: existingUnit.name,
          unitLevel: existingUnit.level,
          occurrenceKey: eOcc.occurrenceKey,
          startAt: eOcc.startAt,
          endAt: eOcc.endAt,
          allDay: eOcc.allDay,
          relation,
        };

        if (relation === 'same' || relation === 'above') {
          if (!directMap.has(key)) directMap.set(key, clash);
        } else {
          if (!belowMap.has(key)) belowMap.set(key, clash);
        }
      }
    }
  }

  const direct = Array.from(directMap.values()).sort((a, b) => a.startAt - b.startAt);
  const below = Array.from(belowMap.values()).sort((a, b) => a.startAt - b.startAt);
  const summary = buildBelowSummary(below);

  return {
    direct,
    below,
    belowProgrammeCount: summary.programmeCount,
    belowUnitCount: summary.unitCount,
    belowSummaryLabel: summary.label,
  };
}
