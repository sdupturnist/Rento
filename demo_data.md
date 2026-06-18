# Implementation Plan - Demo Data Seeding (May 1 - Aug 31, 2026)

This plan details the script-based approach to seed realistic, diverse demo data in the local `rento` database, covering assignments and resource blocks for the period of **May 1, 2026, to August 31, 2026**.

Per your latest feedback, the seeding script will **only** populate the **assignments** and **assignment blocks** (no daily logs). You will then manually generate **exactly 15 timesheets and invoices** for dates ending on or before today (**June 17, 2026**).

---

## User Review Required

Please review the updated seeding scope and manual timesheet plan.

> [!IMPORTANT]
> - **Seeding Scope**: Assignments and assignment blocks only. Daily time logs, timesheets, and invoices will NOT be seeded by the script.
> - **Manual Generation**: 15 manual timesheets ending on or before today (`2026-06-17`).

---

## Part 1: Seeding Plan — 16 Assignments & Blocks

We will seed 16 assignments covering different billing cycles, resource blocks, and detour options.

### Group A: Starts BEFORE Today (June 17, 2026) — 8 Assignments

1. **ASG-1001 (Bare Vehicle - DAILY)**
   - **Customer / Project**: Emaar Properties PJSC / Burj Khalifa Maintenance Phase 4
   - **Dates**: May 1 to May 10 (10 days)
   - **Resources**: `VEH-1001` (CAT Excavator) (No operator)
2. **ASG-1002 (Vehicle with Operator - DAILY)**
   - **Customer / Project**: ALEC Engineering & Contracting / One Za'abeel Tower Site
   - **Dates**: May 1 to May 20 (20 days)
   - **Resources**: `VEH-1002` (CAT Bulldozer) + Operator `OPR-1001` (Sarath Kumar)
3. **ASG-1003 (Standalone Materials - DAILY)**
   - **Customer / Project**: CSCEC / Etihad Rail Infrastructure Package A
   - **Dates**: May 10 to May 25 (16 days)
   - **Resources**: `MAT-1001` (Traffic Cones), Qty: 150
4. **ASG-1004 (Standalone Labour - DAILY)**
   - **Customer / Project**: Dutco Balfour Beatty / Jebel Ali Port Expansion Phase 3
   - **Dates**: May 15 to June 5 (22 days)
   - **Resources**: `LAB-1003` (Traffic Marshall), Qty: 8
5. **ASG-1005 (Detour with Bundle Billing)**
   - **Customer / Project**: Six Construct / Yas Island Arena Infrastructure
   - **Dates**: June 1 to June 15 (15 days)
   - **Detour Template**: `DET-1001` (Standard Lane Closure, AED 1800/day)
   - **Allocated Resources**: `VEH-1003` (Komatsu Loader) + `OPR-1002` (Jeevan Lal) + Materials + Labours
6. **ASG-1006 (Detour Billed on Actual Resource Rates)**
   - **Customer / Project**: Multiplex Contracting / Address Residences Marina Vista
   - **Dates**: June 1 to June 30 (30 days)
   - **Detour Template**: `DET-1004` (Heavy Lifting Area Detour)
   - **Allocated Resources**: `VEH-1004` (JCB Backhoe) + `OPR-1003` (Rajesh Sharma) + Materials + Labours
7. **ASG-1007 (Third-Party Vehicle - HOURLY)**
   - **Customer / Project**: Arabtec Construction LLC / Midfield Terminal Expansion
   - **Dates**: June 5 to June 16 (12 days)
   - **Resources**: `VEH-1011` (Third Party CAT Loader) + Operator `OPR-1004` (Amit Patel)
8. **ASG-1008 (Mixed Resource Block - HOURLY)**
   - **Customer / Project**: Emaar Properties PJSC / Dubai Mall Expansion Block C
   - **Dates**: June 10 to June 20 (11 days)
   - **Resources**: `VEH-1005` (Toyota Forklift) + Operator `OPR-1005` (Mohammed Ali) + Material `MAT-1003` (Warning Lights, Qty: 20) + Labour `LAB-1004` (Traffic Sign Installer, Qty: 2)

### Group B: Starts ON/AFTER Today (June 17, 2026) — 8 Assignments

9. **ASG-1009 (Bare Vehicle - DAILY)**
   - **Customer / Project**: Emaar Properties PJSC / Burj Khalifa Maintenance Phase 4
   - **Dates**: June 20 to July 5 (16 days)
   - **Resources**: `VEH-1006` (VMS Trailer 1)
10. **ASG-1010 (Vehicle with Operator - HOURLY)**
    - **Customer / Project**: ALEC Engineering & Contracting / Dubai Marina Resident Towers
    - **Dates**: July 1 to July 15 (15 days)
    - **Resources**: `VEH-1007` (Arrow Board 1) + Operator `OPR-1006` (Hassan Abbas)
11. **ASG-1011 (Detour with Bundle Billing)**
    - **Customer / Project**: CSCEC / Deira Islands Bridge Construction
    - **Dates**: July 5 to July 25 (21 days)
    - **Detour Template**: `DET-1005` (Night Shift Roadworks Detour, AED 2500/day)
    - **Allocated Resources**: `VEH-1008` (VMS Trailer 2) + Operator `OPR-1007` (Ali Raza) + night shift materials/labours
12. **ASG-1012 (Standalone Labour - HOURLY)**
    - **Customer / Project**: Dutco Balfour Beatty / Sheikh Zayed Road Flyover Rehabilitation
    - **Dates**: July 15 to August 5 (22 days)
    - **Resources**: `LAB-1003` (Traffic Marshall), Qty: 4
13. **ASG-1013 (Mixed Resource Block - DAILY)**
    - **Customer / Project**: Six Construct / Dubai Creek Harbor Tower Foundation
    - **Dates**: August 1 to August 15 (15 days)
    - **Resources**: `VEH-1009` (Light Tower) + Operator `OPR-1008` (John Smith) + Material `MAT-1006` (Warning Tape, Qty: 5) + Labour `LAB-1003` (Traffic Marshall, Qty: 3)
14. **ASG-1014 (Detour with Bundle Billing - DAILY)**
    - **Customer / Project**: Multiplex Contracting / Address Residences Marina Vista
    - **Dates**: August 1 to August 31 (31 days)
    - **Detour Template**: `DET-1006` (Pedestrian Safety Diversion, AED 800/day)
    - **Allocated Resources**: Materials (Temporary Pedestrian barriers, Qty 40) + General Labour (Qty 2)
15. **ASG-1015 (Vehicle with Operator - DAILY)**
    - **Customer / Project**: Shapoorji Pallonji Mideast LLC / Mudon Al Ranim Site Setup
    - **Dates**: August 10 to August 25 (16 days)
    - **Resources**: `VEH-1010` (Arrow Board 2) + Operator `OPR-1009` (Mark Taylor)
16. **ASG-1016 (Internal Operations - DAILY)**
    - **Customer / Project**: _None_ (Internal, isInternal = 1)
    - **Dates**: August 15 to August 31 (17 days)
    - **Resources**: `VEH-1005` (Toyota Forklift) + Operator `OPR-1010` (Jose Santos)

---

## Part 2: Manual Timesheet & Invoice Generation Plan

Since timesheets cannot cover future dates, you can manually generate **exactly 15 timesheets** (and 15 invoices) for periods ending on or before **June 17, 2026** (today).

### Manual Timesheet & Invoice Checklist (15 Total)

| No. | Customer | Project | Source Assignment | Timesheet Period (Up to Today) | Description / Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | Emaar | Burj Khalifa | `ASG-1001` | May 1 - May 10 | Bare vehicle Excavator |
| **2** | ALEC | One Za'abeel | `ASG-1002` | May 1 - May 10 (Split 1) | Bulldozer + Operator |
| **3** | ALEC | One Za'abeel | `ASG-1002` | May 11 - May 20 (Split 2) | Bulldozer + Operator |
| **4** | CSCEC | Etihad Rail | `ASG-1003` | May 10 - May 17 (Split 1) | Standalone Cones |
| **5** | CSCEC | Etihad Rail | `ASG-1003` | May 18 - May 25 (Split 2) | Standalone Cones |
| **6** | Dutco | Jebel Ali Port | `ASG-1004` | May 15 - May 20 (Split 1) | Standalone Labour (Marshalls) |
| **7** | Dutco | Jebel Ali Port | `ASG-1004` | May 21 - May 31 (Split 2) | Standalone Labour (Marshalls) |
| **8** | Dutco | Jebel Ali Port | `ASG-1004` | Jun 1 - Jun 5 (Split 3) | Standalone Labour (Marshalls) |
| **9** | Six Construct | Yas Island Arena | `ASG-1005` | Jun 1 - Jun 15 | Detour Bundle billing (AED 1,800/day) |
| **10** | Multiplex | Address Residences | `ASG-1006` | Jun 1 - Jun 10 (Split 1) | Detour unbundled actual rates |
| **11** | Multiplex | Address Residences | `ASG-1006` | Jun 11 - Jun 17 (Split 2) | Detour unbundled actual rates |
| **12** | Arabtec | Midfield Terminal | `ASG-1007` | Jun 5 - Jun 16 | Third-party Loader (Hourly) |
| **13** | Emaar | Dubai Mall | `ASG-1008` | Jun 10 - Jun 15 (Split 1) | Forklift + Operator + Lights |
| **14** | Emaar | Dubai Mall | `ASG-1008` | Jun 16 - Jun 17 (Split 2) | Forklift + Operator + Lights |
| **15** | Emaar | Burj Khalifa | `ASG-1001` & `ASG-1008` | May 1 - Jun 17 (Combined) | Aggregated timesheet for Emaar |

---

## Proposed Changes

We will create a new script:

### [scripts](file:///Volumes/DATA/PROJECT/RentERP/scripts)

#### [NEW] [seed-demo-data.js](file:///Volumes/DATA/PROJECT/RentERP/scripts/seed-demo-data.js)
This script will:
1. Connect to the local MySQL database.
2. Purge old transactional data (`invoices`, `invoice_items`, `timesheets`, `timesheet_lines`, `timesheet_assignments`, `daily_time_logs`, `assignment_blocks`, `assignments`) to make the seed process repeatable and clean.
3. Dynamically query customers, projects, vehicles, operators, materials, labors, and detour templates to build resource mappings.
4. Insert exactly 16 assignments and their blocks.
5. Update sequence configuration counters for assignments.

---

## Verification Plan

### Manual Verification
1. Run `node scripts/seed-demo-data.js` and verify it logs successful progress.
2. Log into the RentERP web dashboard and verify the 16 active assignments appear in the **Assignments** module.
3. Test manually generating one of the split timesheets (e.g. ALEC One Za'abeel from May 1 to May 10) in the **Timesheets** generation UI and check that the system is ready to generate them.
