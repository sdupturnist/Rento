"use client";
import { useCallback, useEffect, useRef } from "react";

// Some forms upload a file to storage immediately on file-input selection
// (edit mode, so the file can land in its real vehicle/<id>/... folder)
// rather than staging it client-side and uploading only on Save. If the user
// then cancels/navigates away without saving, that file is orphaned: it's on
// disk/S3 with nothing in the DB referencing it, and storage-usage accounting
// (incremented at upload time) never gets decremented.
//
// Call trackUpload(url) right after each such immediate upload succeeds.
// Call commit(keepUrls) right after a successful save with the URLs that
// ended up persisted — anything tracked but not in keepUrls gets deleted
// (covers "uploaded, then the row was removed before saving"). If the
// component unmounts without ever calling commit (Cancel / nav away with no
// save), every tracked URL is cleaned up.
export function useUploadCleanup() {
    const trackedRef = useRef(new Set());
    const committedRef = useRef(false);

    const trackUpload = useCallback((url) => {
        if (url) trackedRef.current.add(url);
    }, []);

    const cleanup = useCallback((urls) => {
        const list = Array.from(new Set(urls)).filter(Boolean);
        if (list.length === 0) return;
        fetch("/api/upload/cleanup", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ urls: list }),
            keepalive: true,
        }).catch(() => {});
    }, []);

    const commit = useCallback((keepUrls = []) => {
        const keep = new Set(keepUrls.filter(Boolean));
        const orphaned = Array.from(trackedRef.current).filter((url) => !keep.has(url));
        cleanup(orphaned);
        committedRef.current = true;
    }, [cleanup]);

    useEffect(() => {
        return () => {
            if (committedRef.current) return;
            cleanup(Array.from(trackedRef.current));
        };
    }, [cleanup]);

    return { trackUpload, commit };
}
