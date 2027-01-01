import { UNIT_LEVEL_ORDER } from './constants';
import type { AssignmentView, LeaderRole, Unit, UnitLevel } from './types';

export const EXPECTED_PARENT_LEVEL: Record<UnitLevel, UnitLevel | null> = {
  gc: null,
  division: 'gc',
  union: 'division',
  mission: 'union',
  zone: 'mission',
  district: 'zone',
  church: 'district',
};

export function buildUnitMap(units: ReadonlyArray<Unit>): Map<string, Unit> {
  const map = new Map<string, Unit>();
  for (const u of units) {
    map.set(u.id, u);
  }
  return map;
}

export function getAncestorIds(unitId: string, unitMap: Map<string, Unit>): Set<string> {
  const ancestors = new Set<string>();
  let current = unitMap.get(unitId);
  let depth = 0;
  while (current && current.parentId && depth < 16) {
    depth++;
    ancestors.add(current.parentId);
    current = unitMap.get(current.parentId);
  }
  return ancestors;
}

export function getDescendantIds(unitId: string, units: ReadonlyArray<Unit>): Set<string> {
  const childrenMap = new Map<string, string[]>();
  for (const u of units) {
    if (!u.parentId) continue;
    const list = childrenMap.get(u.parentId) ?? [];
    list.push(u.id);
    childrenMap.set(u.parentId, list);
  }

  const result = new Set<string>();
  const stack: string[] = [unitId];
  while (stack.length > 0) {
    const id = stack.pop();
    if (!id) continue;
    const children = childrenMap.get(id) ?? [];
    for (const childId of children) {
      if (!result.has(childId)) {
        result.add(childId);
        stack.push(childId);
      }
    }
  }
  return result;
}

export function getUnitRelation(
  unitAId: string,
  unitBId: string,
  unitMap: Map<string, Unit>,
): 'same' | 'above' | 'below' | 'unrelated' {
  if (unitAId === unitBId) return 'same';
  const aAncestors = getAncestorIds(unitAId, unitMap);
  if (aAncestors.has(unitBId)) return 'above'; // B is above A
  const bAncestors = getAncestorIds(unitBId, unitMap);
  if (bAncestors.has(unitAId)) return 'below'; // B is below A
  return 'unrelated';
}

export function isMissionAdmin(
  assignments: ReadonlyArray<Pick<AssignmentView, 'role'>>,
  isSuperAdmin = false,
): boolean {
  if (isSuperAdmin) return true;
  return assignments.some((a) => a.role === 'mission_admin');
}

export function isAnyLeader(
  assignments: ReadonlyArray<Pick<AssignmentView, 'role'>>,
  isSuperAdmin = false,
): boolean {
  return isSuperAdmin || assignments.length > 0;
}

const HIGHER_LEVELS: ReadonlySet<UnitLevel> = new Set(['mission', 'union', 'division', 'gc']);

export function canManageUnitEvents(
  assignments: ReadonlyArray<Pick<AssignmentView, 'unitId' | 'role'>>,
  isSuperAdmin: boolean,
  targetUnit: Unit,
): boolean {
  if (isMissionAdmin(assignments, isSuperAdmin) && HIGHER_LEVELS.has(targetUnit.level)) {
    return true;
  }
  return assignments.some((a) => a.unitId === targetUnit.id);
}

export function canEditBankAccount(
  assignments: ReadonlyArray<Pick<AssignmentView, 'unitId' | 'role'>>,
  isSuperAdmin: boolean,
  targetUnit: Unit,
): boolean {
  return canManageUnitEvents(assignments, isSuperAdmin, targetUnit);
}

export function canManageUnitRegistrations(
  assignments: ReadonlyArray<Pick<AssignmentView, 'unitId' | 'role'>>,
  isSuperAdmin: boolean,
  targetUnit: Unit,
  targetUnitHasActiveLeader: boolean,
): boolean {
  if (canManageUnitEvents(assignments, isSuperAdmin, targetUnit)) return true;
  if (isMissionAdmin(assignments, isSuperAdmin) && (!targetUnitHasActiveLeader || !targetUnit.active)) {
    return true;
  }
  return false;
}

export function canAssignRole(
  assignments: ReadonlyArray<Pick<AssignmentView, 'unitId' | 'role'>>,
  isSuperAdmin: boolean,
  targetRole: LeaderRole,
  targetUnit: Unit,
  _unitMap: Map<string, Unit>,
): boolean {
  if (targetRole === 'mission_admin') {
    return isSuperAdmin;
  }
  if (isMissionAdmin(assignments, isSuperAdmin)) {
    return (
      (targetRole === 'zonal_leader' && targetUnit.level === 'zone') ||
      (targetRole === 'district_leader' && targetUnit.level === 'district') ||
      (targetRole === 'church_leader' && targetUnit.level === 'church')
    );
  }
  if (targetRole === 'church_leader' && targetUnit.level === 'church') {
    return assignments.some(
      (a) => a.role === 'district_leader' && a.unitId === targetUnit.parentId,
    );
  }
  return false;
}

export function canRemoveRole(
  assignments: ReadonlyArray<Pick<AssignmentView, 'unitId' | 'role'>>,
  isSuperAdmin: boolean,
  targetRole: LeaderRole,
  targetUnit: Unit,
  unitMap: Map<string, Unit>,
): boolean {
  return canAssignRole(assignments, isSuperAdmin, targetRole, targetUnit, unitMap);
}

export function getPublishableUnits(
  assignments: ReadonlyArray<Pick<AssignmentView, 'unitId' | 'role'>>,
  isSuperAdmin: boolean,
  units: ReadonlyArray<Unit>,
): Unit[] {
  const admin = isMissionAdmin(assignments, isSuperAdmin);
  const directIds = new Set(assignments.map((a) => a.unitId));
  return units
    .filter((u) => u.active && (directIds.has(u.id) || (admin && HIGHER_LEVELS.has(u.level))))
    .sort((a, b) => UNIT_LEVEL_ORDER[a.level] - UNIT_LEVEL_ORDER[b.level] || a.name.localeCompare(b.name));
}

export function getDefaultFeedUnitIds(
  units: ReadonlyArray<Unit>,
  memberDistrictId?: string | null,
  memberChurchId?: string | null,
  assignments: ReadonlyArray<Pick<AssignmentView, 'unitId' | 'role'>> = [],
  includeUnderMine = false,
  extraUnitIds: ReadonlyArray<string> = [],
): Set<string> {
  const unitMap = buildUnitMap(units);
  const feed = new Set<string>();

  for (const u of units) {
    if (HIGHER_LEVELS.has(u.level)) feed.add(u.id);
  }

  const addWithAncestors = (unitId: string | null | undefined): void => {
    if (!unitId) return;
    feed.add(unitId);
    for (const anc of getAncestorIds(unitId, unitMap)) {
      feed.add(anc);
    }
  };

  addWithAncestors(memberDistrictId);
  addWithAncestors(memberChurchId);

  for (const a of assignments) {
    addWithAncestors(a.unitId);
    if (includeUnderMine) {
      for (const desc of getDescendantIds(a.unitId, units)) {
        feed.add(desc);
      }
    }
  }

  for (const extra of extraUnitIds) {
    feed.add(extra);
  }

  return feed;
}

export function roleLabel(role: LeaderRole): string {
  switch (role) {
    case 'mission_admin':
      return 'Mission Admin';
    case 'zonal_leader':
      return 'Zonal Leader';
    case 'district_leader':
      return 'District Leader';
    case 'church_leader':
      return 'Church Leader';
  }
}
