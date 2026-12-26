const { collections } = require('../config/db');
const { categoriesFor, departmentFor } = require('./constants');
const { getReporterIds, timelineEntry } = require('./incidentHelpers');
const { notifyUsers } = require('./notify');
const { escapeRegex } = require('./validators');

/**
 * Automatic assignment ("routing").
 *   1. The incident category decides the department (CATEGORY_DEPARTMENT in constants.js).
 *   2. Among the ACTIVE staff of that department, the one with the fewest open cases gets it (ties are broken at random).
 *   3. The person who filed the report is never picked for their own report.
 *   4. If nobody in the department is available the report waits unassigned; it is routed as soon as a staff member is
 *      added to, reactivated in, or moved into that department.
 */

/** Active staff of `department` who are not in `excludeIds`, least busy first. Returns one user doc or null. */
async function pickHandler(department, excludeIds = []) {
  const skip = new Set(excludeIds.filter(Boolean).map(String));
  const staff = await collections
    .users()
    .find(
      { role: 'staff', isActive: true, department: new RegExp(`^\\s*${escapeRegex(department)}\\s*$`, 'i') },
      { projection: { name: 1, department: 1 } },
    )
    .toArray();
  const candidates = staff.filter((s) => !skip.has(String(s._id)));
  if (!candidates.length) return null;

  const rows = await collections
    .incidents()
    .aggregate([
      { $match: { assignedTo: { $in: candidates.map((c) => c._id) }, status: { $ne: 'Resolved' } } },
      { $group: { _id: '$assignedTo', count: { $sum: 1 } } },
    ])
    .toArray();
  const load = new Map(rows.map((r) => [String(r._id), r.count]));
  const open = (c) => load.get(String(c._id)) ?? 0;
  const least = Math.min(...candidates.map(open));
  const tied = candidates.filter((c) => open(c) === least);
  return tied[Math.floor(Math.random() * tied.length)];
}

/** Decides who should handle a report of `category`. Does not write anything. */
async function chooseHandler(category, excludeIds = []) {
  const department = departmentFor(category);
  const handler = await pickHandler(department, excludeIds);
  return { department, handler };
}

/** Text for the internal timeline entry that records an automatic assignment. */
const routedText = (handler, department) =>
  handler
    ? `Automatically assigned to ${handler.name} (${department})`
    : `No staff available in ${department}. Waiting for a staff member to be added to this department.`;

/**
 * Routes an EXISTING incident (used when a handler leaves, a category changes, or staff are added).
 * Returns the chosen handler, or null when the report stays in the waiting queue.
 */
async function routeIncident(incident, { excludeIds = [], note } = {}) {
  const reporterIds = await getReporterIds(incident); // server-side only, used to avoid self-assignment
  const { department, handler } = await chooseHandler(incident.category, [...excludeIds, ...reporterIds]);
  const text = note ? `${note}. ${routedText(handler, department)}` : routedText(handler, department);
  await collections.incidents().updateOne(
    { _id: incident._id },
    {
      $set: { assignedTo: handler ? handler._id : null, assignedDepartment: department, assignedBy: null, updatedAt: new Date() },
      $push: { timeline: timelineEntry(null, text, { internal: true }) },
    },
  );
  if (handler) {
    await notifyUsers([handler._id], {
      incidentId: incident._id,
      referenceId: incident.referenceId,
      type: 'assigned',
      title: 'New case assigned to you',
      message: `Report ${incident.referenceId} (${incident.category}) was assigned to you.`,
    });
  }
  return handler;
}

/** Routes the open, unassigned reports whose category belongs to `department` (oldest first). */
async function assignWaiting(department) {
  if (!department) return 0;
  const waiting = await collections
    .incidents()
    .find({ assignedTo: null, status: { $ne: 'Resolved' }, category: { $in: categoriesFor(department) } })
    .sort({ createdAt: 1 })
    .limit(500)
    .toArray();
  let assigned = 0;
  for (const incident of waiting) {
    const handler = await routeIncident(incident);
    if (!handler) break; // nobody available for this department, so the rest cannot be placed either
    assigned += 1;
  }
  return assigned;
}

/**
 * Takes the open cases away from `userId` and routes each one to someone else.
 * With `keepDepartment`, cases that still belong to that department stay where they are.
 */
async function releaseOpenCases(userId, { reason, keepDepartment } = {}) {
  const open = await collections.incidents().find({ assignedTo: userId, status: { $ne: 'Resolved' } }).toArray();
  let moved = 0;
  for (const incident of open) {
    if (keepDepartment && departmentFor(incident.category) === keepDepartment) continue;
    await routeIncident(incident, { excludeIds: [userId], note: reason });
    moved += 1;
  }
  return moved;
}

module.exports = { chooseHandler, routedText, routeIncident, assignWaiting, releaseOpenCases };
