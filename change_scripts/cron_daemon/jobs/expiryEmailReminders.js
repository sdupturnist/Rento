const { db } = require("../db");
const nodemailer = require("nodemailer");
const crypto = require("crypto");
const { zonedDateStr } = require("../schedule-utils");

function getUrgency(daysRemaining, thresholds) {
    if (daysRemaining < 0) return "expired";
    if (daysRemaining <= 7) return "urgent";
    const sorted = [...thresholds].sort((a, b) => a - b);
    for (const t of sorted) {
        if (daysRemaining <= t) return `due-in-${t}`;
    }
    return "upcoming";
}

function decryptSmtpPassword(value, secretKey) {
    const ENC_PREFIX = "enc:";
    if (!value || !value.startsWith(ENC_PREFIX)) return value;
    try {
        const buf = Buffer.from(value.slice(ENC_PREFIX.length), "base64");
        const iv = buf.subarray(0, 12);
        const tag = buf.subarray(12, 28);
        const data = buf.subarray(28);
        const key = crypto.createHash("sha256").update(secretKey).digest();
        const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
    } catch (e) {
        console.error("[RENT_CRON] [SMTP Decryption Fail]:", e.message);
        return null;
    }
}

async function processExpiryEmailReminders(params = {}) {
    const windowStart = params.windowStart || new Date();
    // Dedup key = business-timezone calendar date. (The old UTC slice of the instant put a 01:00
    // local window on the previous UTC day, and a manual run later the same day on a different
    // key, so the same day could be emailed twice.)
    const runIdStr = zonedDateStr(windowStart, params.timezone || "UTC");

    // 1. Fetch Notification Settings
    const settings = await db.queryOne("SELECT * FROM `notification_settings` LIMIT 1");
    if (!settings || !settings.enableExpiryEmailReminders) {
        return {
            processed: false,
            created: 0,
            skipped: 0,
            reason: "Expiry email reminders disabled in settings",
        };
    }

    // 2. Resolve thresholds and recipients
    let vehicleThresholds = [7, 14, 30];
    let operatorThresholds = [7, 14, 30];
    try {
        if (settings.vehicleExpiryThresholds) {
            vehicleThresholds = typeof settings.vehicleExpiryThresholds === "string"
                ? JSON.parse(settings.vehicleExpiryThresholds).map(Number)
                : settings.vehicleExpiryThresholds.map(Number);
        }
        if (settings.operatorExpiryThresholds) {
            operatorThresholds = typeof settings.operatorExpiryThresholds === "string"
                ? JSON.parse(settings.operatorExpiryThresholds).map(Number)
                : settings.operatorExpiryThresholds.map(Number);
        }
    } catch (e) {
        // Fallback to default
    }

    const maxVehicleThreshold = vehicleThresholds.length > 0 ? Math.max(...vehicleThresholds) : 0;
    const maxOperatorThreshold = operatorThresholds.length > 0 ? Math.max(...operatorThresholds) : 0;

    let recipients = [];
    try {
        recipients = typeof settings.expiryReminderRecipients === "string"
            ? JSON.parse(settings.expiryReminderRecipients)
            : (Array.isArray(settings.expiryReminderRecipients) ? settings.expiryReminderRecipients : []);
    } catch (e) {
        recipients = [];
    }

    recipients = recipients.filter(r => r && typeof r === "string" && r.trim().length > 0);
    if (recipients.length > 5) {
        recipients = recipients.slice(0, 5); // Cap to prevent abuse
    }

    if (recipients.length === 0) {
        return {
            processed: false,
            created: 0,
            skipped: 0,
            reason: "No valid email recipients configured",
        };
    }

    // 3. Check frequency (Weekly on Monday)
    if (settings.expiryReminderFrequency === "WEEKLY") {
        if (windowStart.getDay() !== 1) { // 1 = Monday
            return {
                processed: false,
                created: 0,
                skipped: 1,
                reason: "Frequency is WEEKLY but today is not Monday",
            };
        }
    }

    // 4. Deduplicate logs (check YYYY-MM-DD runId)
    const existingLog = await db.queryOne(
        "SELECT id, status FROM `expiry_reminder_logs` WHERE runId = ? AND tenantSubdomain = 'standalone' LIMIT 1",
        [runIdStr]
    );

    if (existingLog && (existingLog.status === "SENT" || existingLog.status === "SKIPPED_EMPTY")) {
        return {
            processed: false,
            created: 0,
            skipped: 1,
            reason: `Already processed expiry reminder alerts for date ${runIdStr}`,
        };
    }

    // 5. Query active expirations
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const items = [];

    const diffInDays = (dateA, dateB) => {
        const t1 = new Date(dateA).getTime();
        const t2 = new Date(dateB).getTime();
        return Math.ceil((t1 - t2) / (1000 * 60 * 60 * 24));
    };

    // A. Vehicles Expirations
    if (maxVehicleThreshold > 0) {
        const [vehicles] = await db(`
            SELECT v.id, v.regNo, v.registrationExpiry, b.name as brandName FROM \`vehicles\` v
            LEFT JOIN \`vehicle_brands\` b ON b.id = v.brandId
            WHERE v.status = 'ACTIVE'
        `);

        for (const v of vehicles) {
            if (v.registrationExpiry) {
                const daysRemaining = diffInDays(v.registrationExpiry, today);
                if (daysRemaining <= maxVehicleThreshold) {
                    items.push({
                        type: "Vehicle Registration",
                        entityId: v.id,
                        entityName: v.regNo || "Unknown Registration",
                        reference: v.brandName || "Unknown Brand",
                        daysRemaining,
                        urgency: getUrgency(daysRemaining, vehicleThresholds),
                    });
                }
            }
        }

        // B. Vehicle Documents Expirations
        const [vehicleDocs] = await db(`
            SELECT d.id, d.name, d.expiryDate, d.vehicleId, v.regNo FROM \`vehicle_documents\` d
            JOIN \`vehicles\` v ON v.id = d.vehicleId
            WHERE v.status = 'ACTIVE'
        `);

        for (const doc of vehicleDocs) {
            if (doc.expiryDate) {
                const daysRemaining = diffInDays(doc.expiryDate, today);
                if (daysRemaining <= maxVehicleThreshold) {
                    items.push({
                        type: "Vehicle Document",
                        entityId: doc.vehicleId,
                        entityName: doc.name || "Vehicle Document",
                        reference: doc.regNo || "Unknown Registration",
                        daysRemaining,
                        urgency: getUrgency(daysRemaining, vehicleThresholds),
                    });
                }
            }
        }
    }

    // C. Operators Expirations
    if (maxOperatorThreshold > 0) {
        const [operators] = await db(`
            SELECT id, name, licenseNumber, licenseExpiry FROM \`operators\`
            WHERE status = 'ACTIVE'
        `);

        for (const o of operators) {
            if (o.licenseExpiry) {
                const daysRemaining = diffInDays(o.licenseExpiry, today);
                if (daysRemaining <= maxOperatorThreshold) {
                    items.push({
                        type: "Operator License",
                        entityId: o.id,
                        entityName: o.name || "Unknown Operator",
                        reference: o.licenseNumber || "N/A",
                        daysRemaining,
                        urgency: getUrgency(daysRemaining, operatorThresholds),
                    });
                }
            }
        }

        // D. Operator Documents Expirations
        const [operatorDocs] = await db(`
            SELECT d.id, d.name, d.expiryDate, d.operatorId, o.name as operatorName FROM \`operator_documents\` d
            JOIN \`operators\` o ON o.id = d.operatorId
            WHERE o.status = 'ACTIVE'
        `);

        for (const doc of operatorDocs) {
            if (doc.expiryDate) {
                const daysRemaining = diffInDays(doc.expiryDate, today);
                if (daysRemaining <= maxOperatorThreshold) {
                    items.push({
                        type: "Operator Document",
                        entityId: doc.operatorId,
                        entityName: doc.name || "Operator Document",
                        reference: doc.operatorName || "Unknown Operator",
                        daysRemaining,
                        urgency: getUrgency(daysRemaining, operatorThresholds),
                    });
                }
            }
        }
    }

    // E. Labour Documents Expirations (person-mode labourers; same thresholds as operators)
    if (maxOperatorThreshold > 0) {
        try {
            const [labourDocs] = await db(`
                SELECT d.id, d.name, d.expiryDate, d.labourId, l.labourType as labourName FROM \`labour_documents\` d
                JOIN \`labours\` l ON l.id = d.labourId
                WHERE l.status = 'ACTIVE'
            `);
            for (const doc of labourDocs) {
                if (doc.expiryDate) {
                    const daysRemaining = diffInDays(doc.expiryDate, today);
                    if (daysRemaining <= maxOperatorThreshold) {
                        items.push({
                            type: "Labour Document",
                            entityId: doc.labourId,
                            entityName: doc.name || "Labour Document",
                            reference: doc.labourName || "Unknown Labourer",
                            daysRemaining,
                            urgency: getUrgency(daysRemaining, operatorThresholds),
                        });
                    }
                }
            }
        } catch (e) {
            // labour_documents table missing (person-mode migration not applied) — skip.
        }
    }

    // Filter items matching urgency
    const targetItems = items.filter(i => 
        ["expired", "urgent", "upcoming", "due-in-7", "due-in-14", "due-in-30", "due-in-60", "due-in-180"]
            .some(u => i.urgency.includes(u) || i.urgency === u)
    );

    targetItems.sort((a, b) => a.daysRemaining - b.daysRemaining);

    if (targetItems.length === 0) {
        // Record skipped empty check
        await db(`
            INSERT INTO \`expiry_reminder_logs\` (runId, tenantSubdomain, recipient, itemCount, status, createdAt)
            VALUES (?, 'standalone', 'none', 0, 'SKIPPED_EMPTY', NOW())
        `, [runIdStr]);
        return {
            processed: true,
            created: 0,
            skipped: 1,
            reason: "No document or operator expirations met the warning threshold criteria",
        };
    }

    // 6. Connect via SMTP configuration
    const smtpSettings = await db.queryOne("SELECT * FROM `smtp_settings` LIMIT 1");
    if (!smtpSettings) {
        return {
            processed: false,
            created: 0,
            skipped: 1,
            reason: "SMTP settings not found in database",
        };
    }

    const decryptedPassword = decryptSmtpPassword(smtpSettings.password, process.env.SMTP_SECRET_KEY);
    if (!decryptedPassword) {
        return {
            processed: false,
            created: 0,
            skipped: 1,
            reason: "Could not decrypt SMTP password credentials",
        };
    }

    const transporter = nodemailer.createTransport({
        host: smtpSettings.host,
        port: Number(smtpSettings.port),
        secure: !!smtpSettings.secure,
        auth: {
            user: smtpSettings.username,
            pass: decryptedPassword,
        },
    });

    const branding = await db.queryOne("SELECT appName, primaryColor FROM `branding_settings` LIMIT 1");
    const appName = branding?.appName || "RentERP";
    const primaryColor = branding?.primaryColor || "#4f46e5";

    const generateTableRows = (list) => {
        if (!list || list.length === 0) {
            return `<tr><td colspan="4" style="padding:12px;text-align:center;color:#6b7280;background-color:#f9fafb;">No items in this category.</td></tr>`;
        }
        return list.map(item => `
            <tr>
                <td style="padding:12px;border-bottom:1px solid #e5e7eb;"><strong>${item.entityName}</strong></td>
                <td style="padding:12px;border-bottom:1px solid #e5e7eb;">${item.type}</td>
                <td style="padding:12px;border-bottom:1px solid #e5e7eb;">${item.reference}</td>
                <td style="padding:12px;border-bottom:1px solid #e5e7eb;color:${item.daysRemaining < 0 ? '#dc2626' : (item.daysRemaining <= 7 ? '#d97706' : '#4b5563')};font-weight:bold;">
                    ${item.daysRemaining < 0 ? 'Expired' : (item.daysRemaining === 0 ? 'Today' : `In ${item.daysRemaining} days`)}
                </td>
            </tr>
        `).join('');
    };

    const expired = targetItems.filter(i => i.daysRemaining < 0);
    const urgent = targetItems.filter(i => i.daysRemaining >= 0 && i.daysRemaining <= 7);
    const upcoming = targetItems.filter(i => i.daysRemaining > 7);

    const htmlContent = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #111827;">
        <div style="background-color: ${primaryColor}; padding: 20px; text-align: center; border-radius: 8px 8px 0 0;">
            <h1 style="color: white; margin: 0; font-size: 24px;">${appName}</h1>
            <p style="color: rgba(255,255,255,0.8); margin: 5px 0 0 0;">Automated Expiry Alert</p>
        </div>
        <div style="padding: 24px; border: 1px solid #e5e7eb; border-top: none; border-radius: 0 0 8px 8px;">
            <p>You have <strong>${targetItems.length}</strong> items that require your attention regarding document and validity expirations.</p>
            
            ${expired.length > 0 ? `
                <h3 style="color: #dc2626; border-bottom: 2px solid #dc2626; padding-bottom: 4px; margin-top: 24px;">Expired Items (${expired.length})</h3>
                <table style="width: 100%; border-collapse: collapse; text-align: left; font-size: 14px;">
                    <thead>
                        <tr style="background-color: #f3f4f6;">
                            <th style="padding: 10px; border-bottom: 1px solid #e5e7eb;">Entity</th>
                            <th style="padding: 10px; border-bottom: 1px solid #e5e7eb;">Type</th>
                            <th style="padding: 10px; border-bottom: 1px solid #e5e7eb;">Reference</th>
                            <th style="padding: 10px; border-bottom: 1px solid #e5e7eb;">Status</th>
                        </tr>
                    </thead>
                    <tbody>${generateTableRows(expired)}</tbody>
                </table>
            ` : ''}

            ${urgent.length > 0 ? `
                <h3 style="color: #d97706; border-bottom: 2px solid #d97706; padding-bottom: 4px; margin-top: 24px;">Urgent Items [≤ 7 days] (${urgent.length})</h3>
                <table style="width: 100%; border-collapse: collapse; text-align: left; font-size: 14px;">
                    <thead>
                        <tr style="background-color: #f3f4f6;">
                            <th style="padding: 10px; border-bottom: 1px solid #e5e7eb;">Entity</th>
                            <th style="padding: 10px; border-bottom: 1px solid #e5e7eb;">Type</th>
                            <th style="padding: 10px; border-bottom: 1px solid #e5e7eb;">Reference</th>
                            <th style="padding: 10px; border-bottom: 1px solid #e5e7eb;">Status</th>
                        </tr>
                    </thead>
                    <tbody>${generateTableRows(urgent)}</tbody>
                </table>
            ` : ''}

            ${upcoming.length > 0 ? `
                <h3 style="color: #4b5563; border-bottom: 2px solid #4b5563; padding-bottom: 4px; margin-top: 24px;">Upcoming Expiries (${upcoming.length})</h3>
                <table style="width: 100%; border-collapse: collapse; text-align: left; font-size: 14px;">
                    <thead>
                        <tr style="background-color: #f3f4f6;">
                            <th style="padding: 10px; border-bottom: 1px solid #e5e7eb;">Entity</th>
                            <th style="padding: 10px; border-bottom: 1px solid #e5e7eb;">Type</th>
                            <th style="padding: 10px; border-bottom: 1px solid #e5e7eb;">Reference</th>
                            <th style="padding: 10px; border-bottom: 1px solid #e5e7eb;">Status</th>
                        </tr>
                    </thead>
                    <tbody>${generateTableRows(upcoming)}</tbody>
                </table>
            ` : ''}
            
            <div style="margin-top: 32px; padding-top: 16px; border-top: 1px solid #e5e7eb; text-align: center; color: #6b7280; font-size: 12px;">
                <p>This is an automated notification from ${appName}. Please log in to your dashboard to take action.</p>
            </div>
        </div>
    </div>`;

    // 7. Send the email
    try {
        await transporter.sendMail({
            from: `"${smtpSettings.fromName}" <${smtpSettings.fromEmail}>`,
            to: recipients.join(", "),
            subject: `[${appName}] Action Required: ${targetItems.length} Expiry Alerts`,
            html: htmlContent,
        });

        // The email is out. Bookkeeping failures below must NOT throw, or the job would be
        // retried and the same alert sent again.
        try {
            await db(`
                INSERT INTO \`expiry_reminder_logs\` (runId, tenantSubdomain, recipient, itemCount, status, createdAt)
                VALUES (?, 'standalone', ?, ?, 'SENT', NOW())
            `, [runIdStr, recipients.join(","), targetItems.length]);
            await db("UPDATE `notification_settings` SET lastExpiryReminderSentAt = NOW() WHERE id = ?", [settings.id]);
        } catch (bookkeepingErr) {
            console.error("[RENT_CRON] [Expiry] Email sent but logging it failed (not retrying):", bookkeepingErr.message);
        }

        return {
            processed: true,
            created: 1,
            skipped: 0,
            reason: `Sent ${targetItems.length} expiry items to ${recipients.length} recipients`,
        };
    } catch (err) {
        console.error("[RENT_CRON] [SMTP Send Error]:", err.message);
        
        // Log failure
        await db(`
            INSERT INTO \`expiry_reminder_logs\` (runId, tenantSubdomain, recipient, itemCount, status, error, createdAt)
            VALUES (?, 'standalone', ?, ?, 'FAILED', ?, NOW())
        `, [runIdStr, recipients.join(","), targetItems.length, err.message.slice(0, 500)]);

        throw err;
    }
}

module.exports = {
    processExpiryEmailReminders,
};
