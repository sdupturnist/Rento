import { dbTenant } from "@/app/lib/db";
import { reserveSequentialCode } from "@/app/lib/sequential-code";
import { ensureCustomerColumns } from "@/app/lib/customer-schema";
import { isEmail, loadExistingSet } from "../lookups";

export const customers = {
    key: "customers",
    label: "Customers",
    module: "Customers",
    createAction: "Edit", // mirrors POST /api/clients
    filePrefix: "customers",
    activityType: "CUSTOMER",
    revalidate: ["/customers"],
    async prepare(request) { await ensureCustomerColumns(request); },
    exportLeadColumns: [{ key: "code", header: "Code", type: "text", exportOnly: true }],
    columns: [
        { key: "companyName", header: "Company Name", type: "text", required: true, maxLength: 191 },
        { key: "address", header: "Address", type: "text", maxLength: 191 },
        { key: "email", header: "Email", type: "text", maxLength: 191 },
        { key: "website", header: "Website", type: "text", maxLength: 191 },
        { key: "phoneCountryCode", header: "Phone Country Code", type: "text", maxLength: 10, default: "+971", help: "e.g. +971" },
        { key: "phone", header: "Phone", type: "text", maxLength: 191 },
        { key: "trn", header: "TRN", type: "text", maxLength: 255, help: "Tax registration number" },
        { key: "status", header: "Status", type: "enum", values: ["ACTIVE", "INACTIVE"], default: "ACTIVE" },
        { key: "contactName", header: "Contact Name", type: "text", maxLength: 191, help: "Primary contact person. Required if any other Contact column is filled" },
        { key: "contactDesignation", header: "Contact Designation", type: "text", maxLength: 191 },
        { key: "contactEmail", header: "Contact Email", type: "text", maxLength: 191 },
        { key: "contactPhoneCountryCode", header: "Contact Phone Country Code", type: "text", maxLength: 10, default: "+971" },
        { key: "contactPhone", header: "Contact Phone", type: "text", maxLength: 191 },
    ],
    notes: [
        "Each customer can have one primary contact person on import. Add further contacts and documents on the customer's page.",
        "The export lists each customer's primary contact only.",
    ],
    async loadContext() { return {}; },
    validValues() { return []; },
    sampleRows() {
        return [
            {
                companyName: "Sample Contracting LLC", address: "Industrial Area 3, Sharjah", email: "info@samplecontracting.example",
                website: "www.samplecontracting.example", phoneCountryCode: "+971", phone: "065551234", trn: "100123456700003", status: "ACTIVE",
                contactName: "Omar Hassan", contactDesignation: "Site Manager", contactEmail: "omar@samplecontracting.example",
                contactPhoneCountryCode: "+971", contactPhone: "501234567",
            },
            { companyName: "Second Sample Trading", address: "", email: "", website: "", phoneCountryCode: "+971", phone: "", trn: "", status: "ACTIVE" },
        ];
    },
    resolve(d, ctx, errors) {
        if (d.email && !isEmail(d.email)) errors.push({ column: "Email", message: `Email "${d.email}" is not a valid email address` });
        const contactFilled = d.contactDesignation || d.contactEmail || d.contactPhone;
        if (contactFilled && !d.contactName) errors.push({ column: "Contact Name", message: "Contact Name is required when other Contact columns are filled" });
        if (d.contactEmail && !isEmail(d.contactEmail)) errors.push({ column: "Contact Email", message: `Contact Email "${d.contactEmail}" is not a valid email address` });
    },
    uniqueKeys: [{
        column: "Company Name", label: "Customer",
        get: (d) => d.companyName,
        existing: () => loadExistingSet("SELECT companyName AS v FROM `customers`"),
    }],
    async exportRows() {
        const [rows] = await dbTenant("SELECT * FROM `customers` ORDER BY createdAt, id");
        const [contacts] = await dbTenant("SELECT * FROM `contact_persons` ORDER BY isPrimary DESC, id");
        const primary = new Map();
        for (const c of contacts || []) if (!primary.has(c.customerId)) primary.set(c.customerId, c);
        return rows.map((c) => {
            const p = primary.get(c.id);
            return {
                code: c.customerCode, companyName: c.companyName, address: c.address, email: c.email, website: c.website,
                phoneCountryCode: c.phoneCountryCode, phone: c.phone, trn: c.trn, status: c.status,
                contactName: p?.name, contactDesignation: p?.designation, contactEmail: p?.email,
                contactPhoneCountryCode: p?.phoneCountryCode, contactPhone: p?.phone,
            };
        });
    },
    async insert(tx, d) {
        const { code } = await reserveSequentialCode(tx, {
            tableName: "customer_code_rules",
            createSql: "INSERT INTO `customer_code_rules` (prefix, startingNumber, padding, updatedAt) VALUES (?, ?, ?, NOW())",
            createParams: ["CST", 1001, 4],
            separator: "-",
            entityTableName: "customers",
            entityCodeField: "customerCode",
        });
        const [result] = await tx.execute(
            `INSERT INTO \`customers\` (customerCode, companyName, address, email, website, phone, phoneCountryCode, trn, status, createdAt, updatedAt)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
            [code, d.companyName, d.address || null, d.email || null, d.website || null, d.phone || null,
             d.phoneCountryCode || "+971", d.trn || null, d.status]
        );
        const id = result.insertId;
        if (d.contactName) {
            await tx.execute(
                `INSERT INTO \`contact_persons\` (name, designation, email, phone, phoneCountryCode, isPrimary, customerId)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [d.contactName, d.contactDesignation || null, d.contactEmail || null, d.contactPhone || null,
                 d.contactPhoneCountryCode || "+971", 1, id]
            );
        }
        return { id, description: `Created customer: ${d.companyName}` };
    },
};
