/**
 * Escape the LIKE wildcards (% and _) and the escape character itself so a user's search text is
 * matched literally ("50%" no longer matches everything starting with 50, "A_B" no longer matches
 * "AXB"). MySQL's default LIKE escape character is the backslash, so `LIKE ?` with the result
 * needs no ESCAPE clause. Ordinary search text without those characters is returned unchanged.
 */
export function escapeLike(value) {
    return String(value ?? "").replace(/[\\%_]/g, (ch) => `\\${ch}`);
}
