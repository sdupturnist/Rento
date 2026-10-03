// Pure rules for admin-driven credential changes (kept separate so they are unit-testable).

// A password set by an admin for another account is a temporary one: the owner must change it at
// next login. Setting your own password through the user editor is your own choice.
export function mustChangePasswordAfterAdminReset(actorUserId, targetUserId) {
    return Number(actorUserId) !== Number(targetUserId);
}

// callerRole = { isSystem, name } row of the acting user's role (or undefined).
export function callerCanTouchSuperAdminCredentials(callerRole) {
    return !!(callerRole?.isSystem || callerRole?.name === "Super Admin");
}
