const { db } = require("../db");
const { zonedDateStr } = require("../schedule-utils");

// An assignment is only "expired" once its end DAY has fully passed: the comparison is by
// calendar date in the business timezone (DB endDate values are a mix of midnight and noon
// DATETIMEs, so comparing the raw instant to now completed assignments at the START of
// their last day, stopping blocks and losing that day's time log).
async function autoCompleteExpiredAssignments(params = {}) {
    const now = params?.now ? new Date(params.now) : new Date();
    const todayStr = zonedDateStr(now, params?.timezone || "UTC");

    const [expiredAssignments] = await db(`
        SELECT id, assignmentCode FROM \`assignments\`
        WHERE status = 'ACTIVE' AND DATE(endDate) < ?
    `, [todayStr]);

    if (!expiredAssignments || expiredAssignments.length === 0) {
        return {
            completed: 0,
            updatedAssignments: [],
        };
    }

    const ids = expiredAssignments.map((a) => a.id);
    const [res] = await db(`
        UPDATE \`assignments\` SET status = 'COMPLETED', updatedAt = NOW()
        WHERE id IN (${ids.map(() => '?').join(',')})
    `, ids);

    await db(`
        UPDATE \`assignment_blocks\` SET status = 'STOPPED', updatedAt = NOW()
        WHERE assignmentId IN (${ids.map(() => '?').join(',')}) AND status != 'STOPPED'
    `, ids);

    return {
        completed: Number(res?.affectedRows || 0),
        updatedAssignments: expiredAssignments.map((a) => a.assignmentCode).filter(Boolean),
    };
}

module.exports = {
    autoCompleteExpiredAssignments,
};
