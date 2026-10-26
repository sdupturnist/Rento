import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { verifySession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { monthlyDivisor } from "@/app/lib/rent-type-snapshot";

/**
 * GET /api/quotes/resource-rate?type=VEHICLE|OPERATOR|MATERIAL|LABOUR|DETOUR&id=N&projectId=N
 *
 * Auto-populate-on-select for the Quote form. Nothing upstream in this codebase
 * resolves a resource's rate ahead of time — assignments never touch rates, they
 * only materialize at timesheet generation (see QUOTE_MODULE_CHANGES.md) — so this
 * endpoint has no precedent to copy and resolves each resource type's own rate
 * column directly, normalizing vehicle rates through an hourly rate the same way
 * timesheet-helpers.js:160-166 does (HOURLY as-is, DAILY /fullDayHours, MONTHLY
 * /30/fullDayHours) so the Quote form can offer either HOUR or DAY as the line's
 * unit regardless of how the resource's own rate is configured.
 *
 * fullDayHours resolution honours the same project -> company precedence as
 * invoices (api/invoices/route.js:157-160): a project's own fullDayHours, if set,
 * overrides company_settings.fullDayHours.
 *
 * The Quote UI no longer calls the VEHICLE and OPERATOR cases as of the vehicle
 * category-quoting change (QUOTE_MODULE_CHANGES.md): a quote line prices a vehicle
 * by brand+model (no auto-filled rate — per-unit rates vary too widely within one
 * model to auto-fill safely) and an operator generically (no auto-filled rate
 * either). Both cases are left in place — correct, tested, harmless — for any
 * future "quote against an exact unit/person" mode or other callers.
 */
export async function GET(request) {
    const session = await verifySession();
    const canView = session ? await verifySessionPermission(session, "Quotes", "View") : false;
    if (!session || !canView) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    try {
        const { searchParams } = new URL(request.url);
        const type = (searchParams.get("type") || "").toUpperCase();
        const id = parseInt(searchParams.get("id"), 10);
        const projectId = searchParams.get("projectId") ? parseInt(searchParams.get("projectId"), 10) : null;

        if (!["VEHICLE", "OPERATOR", "MATERIAL", "LABOUR", "DETOUR"].includes(type) || isNaN(id)) {
            return NextResponse.json({ error: "type must be VEHICLE|OPERATOR|MATERIAL|LABOUR|DETOUR and id is required" }, { status: 400 });
        }

        let fullDayHours = 8;
        const [companyRows] = await dbTenant("SELECT * FROM `company_settings` LIMIT 1");
        if (companyRows?.[0]?.fullDayHours) fullDayHours = Number(companyRows[0].fullDayHours);
        // A quote is forward-looking, so it uses the live basis (FIXED_30, or the month of today for CALENDAR_MONTH).
        const monthlyDiv = monthlyDivisor(companyRows?.[0]?.monthlyRateBasis, new Date());
        if (projectId) {
            const [projectRows] = await dbTenant("SELECT fullDayHours FROM `projects` WHERE id = ? LIMIT 1", [projectId]);
            if (Number(projectRows?.[0]?.fullDayHours) > 0) {
                fullDayHours = Number(projectRows[0].fullDayHours);
            }
        }

        if (type === "VEHICLE") {
            const [rows] = await dbTenant(`
                SELECT v.vehicleCode, v.regNo, v.baseRentAmount, v.baseRentType, vt.name as typeName
                FROM \`vehicles\` v
                LEFT JOIN \`vehicle_types\` vt ON vt.id = v.typeId
                WHERE v.id = ? LIMIT 1
            `, [id]);
            const v = rows?.[0];
            if (!v) return NextResponse.json({ error: "Vehicle not found" }, { status: 404 });

            const rawRate = Number(v.baseRentAmount || 0);
            const hourlyRate = v.baseRentType === "HOURLY" ? rawRate
                : v.baseRentType === "DAILY" ? rawRate / fullDayHours
                : rawRate / monthlyDiv / fullDayHours; // MONTHLY
            const dailyRate = Math.round(hourlyRate * fullDayHours * 100) / 100;

            return NextResponse.json({
                description: `${v.typeName || "Vehicle"} - ${v.vehicleCode}${v.regNo ? ` (${v.regNo})` : ""}`,
                unit: v.baseRentType === "HOURLY" ? "HOUR" : "DAY",
                hourlyRate: Math.round(hourlyRate * 100) / 100,
                dailyRate,
                fullDayHours,
            });
        }

        if (type === "OPERATOR") {
            const [rows] = await dbTenant("SELECT operatorCode, name, hourlyRate FROM `operators` WHERE id = ? LIMIT 1", [id]);
            const o = rows?.[0];
            if (!o) return NextResponse.json({ error: "Operator not found" }, { status: 404 });
            const hourlyRate = Number(o.hourlyRate || 0);
            return NextResponse.json({
                description: `Operator: ${o.name}${o.operatorCode ? ` (${o.operatorCode})` : ""}`,
                unit: "HOUR",
                hourlyRate,
                dailyRate: Math.round(hourlyRate * fullDayHours * 100) / 100,
                fullDayHours,
            });
        }

        if (type === "MATERIAL") {
            const [rows] = await dbTenant("SELECT materialCode, name, costPerDay FROM `materials` WHERE id = ? LIMIT 1", [id]);
            const m = rows?.[0];
            if (!m) return NextResponse.json({ error: "Material not found" }, { status: 404 });
            const dailyRate = Number(m.costPerDay || 0);
            return NextResponse.json({
                description: `Material: ${m.name}${m.materialCode ? ` (${m.materialCode})` : ""}`,
                unit: "DAY",
                dailyRate,
                hourlyRate: Math.round((dailyRate / fullDayHours) * 100) / 100,
                fullDayHours,
            });
        }

        if (type === "LABOUR") {
            const [rows] = await dbTenant("SELECT labourCode, labourType, costPerDay, labourMode, hourlyRate FROM `labours` WHERE id = ? LIMIT 1", [id]);
            const l = rows?.[0];
            if (!l) return NextResponse.json({ error: "Labour not found" }, { status: 404 });
            if (l.labourMode === "PERSON") {
                // Person-mode labour prices like an operator: per hour, qty = hours.
                const hourlyRate = Number(l.hourlyRate || 0);
                return NextResponse.json({
                    description: `Labour: ${l.labourType}${l.labourCode ? ` (${l.labourCode})` : ""}`,
                    unit: "HOUR",
                    labourMode: "PERSON",
                    hourlyRate,
                    dailyRate: Math.round(hourlyRate * fullDayHours * 100) / 100,
                    fullDayHours,
                });
            }
            const dailyRate = Number(l.costPerDay || 0);
            return NextResponse.json({
                description: `Labour: ${l.labourType}${l.labourCode ? ` (${l.labourCode})` : ""}`,
                unit: "DAY",
                dailyRate,
                hourlyRate: Math.round((dailyRate / fullDayHours) * 100) / 100,
                fullDayHours,
            });
        }

        // DETOUR
        const [tplRows] = await dbTenant(
            "SELECT templateCode, name, bundleCostEnabled, bundleCostPerDay, vehicleCount, operatorCount, labourCount FROM `detour_service_templates` WHERE id = ? LIMIT 1",
            [id]
        );
        const tpl = tplRows?.[0];
        if (!tpl) return NextResponse.json({ error: "Detour template not found" }, { status: 404 });

        const base = {
            description: tpl.name,
            unit: "DAY",
            vehicleCount: Number(tpl.vehicleCount || 0),
            operatorCount: Number(tpl.operatorCount || 0),
            labourCount: Number(tpl.labourCount || 0),
            fullDayHours,
        };

        if (tpl.bundleCostEnabled) {
            const dailyRate = Number(tpl.bundleCostPerDay || 0);
            return NextResponse.json({
                ...base,
                bundleCostEnabled: true,
                dailyRate,
                hourlyRate: Math.round((dailyRate / fullDayHours) * 100) / 100,
                children: [],
            });
        }

        const [reqRows] = await dbTenant(`
            SELECT r.resourceType, r.resourceId, r.quantity,
                   mat.name as materialName, mat.costPerDay as materialCostPerDay,
                   lab.labourType as labourTypeName, lab.costPerDay as labourCostPerDay, lab.labourMode as labourMode
            FROM \`detour_template_requirements\` r
            LEFT JOIN \`materials\` mat ON mat.id = r.resourceId AND r.resourceType = 'MATERIAL'
            LEFT JOIN \`labours\` lab ON lab.id = r.resourceId AND r.resourceType = 'LABOUR'
            WHERE r.templateId = ?
        `, [id]);

        const children = (reqRows || []).map((r) => {
            const isMaterial = r.resourceType === "MATERIAL";
            const dailyRate = Number((isMaterial ? r.materialCostPerDay : r.labourCostPerDay) || 0);
            return {
                resourceType: r.resourceType,
                resourceId: r.resourceId,
                description: isMaterial ? `Material: ${r.materialName}` : `Labour: ${r.labourTypeName}`,
                unit: "DAY",
                quantity: Number(r.quantity || 1),
                dailyRate,
                hourlyRate: Math.round((dailyRate / fullDayHours) * 100) / 100,
            };
        });

        return NextResponse.json({ ...base, bundleCostEnabled: false, dailyRate: null, hourlyRate: null, children });
    } catch (error) {
        console.error("Failed to resolve quote resource rate:", error);
        return NextResponse.json({ error: "Failed to resolve resource rate" }, { status: 500 });
    }
}
