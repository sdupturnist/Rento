// Single-URL attachment fields (expense attachment, profile avatar, timesheet signed scan,
// project LPO, invoice attachments) used to accept any string. They are later rendered as
// <a href>/<img src> (a "javascript:" value is stored XSS) and, on replace/delete, handed to
// deleteFilesByUrl() (an arbitrary key could delete someone else's file). Every legitimate value
// is the relative URL produced by the upload route.
const STORED_UPLOAD_URL = /^\/api\/(uploads|storage)\/.+$/;

export function isStoredUploadUrl(url) {
    return typeof url === "string" && STORED_UPLOAD_URL.test(url) && !url.includes("..") && !url.includes("\\");
}

// Returns an error message, or null when the value may be saved. Empty/undefined (clearing or
// not touching the field) and a value equal to what is already stored (an unchanged edit that
// re-sends legacy data) are always accepted, so existing records can never become un-editable.
export function attachmentUrlError(next, previous = null, label = "Attachment URL") {
    if (next === undefined || next === null || next === "") return null;
    if (previous && next === previous) return null;
    return isStoredUploadUrl(next) ? null : `${label} is not a valid uploaded file`;
}

// Deletion accepts the same shapes plus the pre-"/api" legacy "/uploads/..." form, so cleaning up
// an old record's file keeps working; anything else (bare keys, other schemes) is never deleted.
const DELETABLE_UPLOAD_URL = /^\/(api\/(uploads|storage)|uploads)\/.+$/;
export function isDeletableUploadUrl(url) {
    return typeof url === "string" && DELETABLE_UPLOAD_URL.test(url) && !url.includes("..") && !url.includes("\\");
}
