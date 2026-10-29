"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import React from "react";
import { LayoutDashboard, Truck, Users, Briefcase, CalendarDays, FileText, BarChart3, Settings, Building2, Clock, ScrollText, Wrench, Receipt, Package, HardHat, Triangle, FileSignature, Handshake, Wallet } from "lucide-react";
import { cn } from "@/app/lib/utils";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
import { SheetClose } from "@/app/Components/ui/sheet";
import { useOwnerModule } from "@/app/Components/owner-payouts/useOwnerModule";
export const navItems = [
    { name: "Dashboard", href: "/", icon: LayoutDashboard },
    { name: "Vehicles", href: "/vehicles", icon: Truck },
    { name: "Suppliers", label: "Owners & Suppliers", href: "/suppliers", icon: Handshake },
    { name: "Operators", href: "/operators", icon: Users },
    { name: "Materials", href: "/materials", icon: Package },
    { name: "Labours", href: "/labours", icon: HardHat },
    { name: "Detour Services", href: "/detour-services", icon: Triangle },
    { name: "Customers", href: "/customers", icon: Building2 },
    { name: "Projects", href: "/projects", icon: Briefcase },
    { name: "Quotes", href: "/quotes", icon: FileSignature },
    { name: "Assignments", href: "/assignments", icon: CalendarDays },
    { name: "Daily Time Logs", href: "/time-logs", icon: Clock },
    { name: "Timesheets", href: "/timesheets", icon: FileText },
    { name: "Invoices", href: "/invoices", icon: FileText },
    { name: "Expenses", href: "/expenses", icon: Receipt },
    { name: "Maintenance", href: "/maintenance", icon: Wrench },
    { name: "Owner Payouts", href: "/owner-payouts", icon: Wallet },
    { name: "Reports", href: "/reports", icon: BarChart3 },
    { name: "Users & Roles", href: "/users", icon: Users },
    { name: "Audit Logs", href: "/audit-logs", icon: ScrollText },
    { name: "Settings", href: "/settings", icon: Settings },
];
export function SidebarNav({ onNavigate, mobile }) {
    const { can, hasRolePermission, loading } = usePermissions();
    const pathname = usePathname();
    const { enabled: ownersEnabled } = useOwnerModule();

    const filteredItems = navItems.filter((item) => {
        switch (item.name) {
            case "Assignments":
                return hasRolePermission("Assignment", "View") || hasRolePermission("Assignment", "Calendar View");
            case "Daily Time Logs":
                return hasRolePermission("Daily Time Logs", "View");
            case "Timesheets":
                return hasRolePermission("Timesheet", "View");
            case "Users & Roles":
                return hasRolePermission("Users & Roles", "View");
            case "Audit Logs":
                return hasRolePermission("Audit Logs", "View");
            case "Reports":
                return hasRolePermission("Reports", "View");
            case "Settings":
                return hasRolePermission("Settings", "View");
            case "Expenses":
                return hasRolePermission("Expenses", "View");
            // Owner management is optional (Settings > Third-Party Owners): its menus only exist while it is switched on.
            case "Suppliers":
            case "Owner Payouts":
                return ownersEnabled && hasRolePermission(item.name, "View");
            default:
                return hasRolePermission(item.name, "View");
        }
    });
    if (loading) {
        return (<nav className="space-y-2">
            {[...Array(6)].map((_, idx) => (<div key={idx} className="h-9 rounded-lg bg-muted animate-pulse" />))}
        </nav>);
    }

    return (<>
        <nav className="space-y-1.5 pb-4 pt-2">
            {filteredItems.map((item) => {
                const isActive = item.href === "/"
                    ? pathname === "/"
                    : pathname === item.href || pathname.startsWith(`${item.href}/`);
                const Icon = item.icon;
                
                const handleClick = (e) => {
                    if (onNavigate) {
                        onNavigate();
                    }
                };

                const linkNode = (
                    <Link key={item.href} href={item.href} onClick={handleClick} data-active={isActive ? "true" : undefined} className={cn("group relative flex items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-medium transition-colors duration-150 ease-[var(--ease-out)] overflow-hidden", isActive
                        ? "bg-accent text-primary"
                        : "text-muted-foreground hover:bg-accent/60 hover:text-foreground")}
                    >
                        <div className={cn("absolute left-0 top-1/2 -translate-y-1/2 h-5 w-[3px] rounded-r-full bg-primary transition-transform duration-150 ease-[var(--ease-out)] origin-center", isActive ? "scale-y-100" : "scale-y-0")} />
                        <Icon className={cn("h-[18px] w-[18px] relative z-10 shrink-0 transition-transform duration-150 ease-[var(--ease-out)] group-hover:scale-110", isActive ? "text-primary" : "text-muted-foreground/80 group-hover:text-foreground")} />
                        <span className="relative z-10 flex-1">{item.name}</span>
                    </Link>
                );

                return mobile && SheetClose ? (
                    <SheetClose key={`wrapper-${item.href}`} asChild>
                        {linkNode}
                    </SheetClose>
                ) : (
                    <React.Fragment key={`wrapper-${item.href}`}>{linkNode}</React.Fragment>
                );
            })}
        </nav>
    </>);
}
export function Sidebar({ branding }) {
    const appName = branding?.appName || "";
    const logoUrl = branding?.logoUrl || "";
    const slogan = branding?.slogan || "";
    return (<div className="hidden lg:flex h-screen min-h-0 flex-col bg-sidebar border-r border-sidebar-border w-60 min-w-[15rem] md:w-64 md:min-w-64">
        <div className="px-4 pt-6 pb-4 shrink-0">
            <Link href="/" className="flex items-center gap-3 pl-2 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
                {logoUrl ? (
                    <img src={logoUrl} alt="Logo" className="h-10 w-auto object-contain" />
                ) : (
                    <div className="h-10 w-10 rounded-lg bg-primary flex items-center justify-center">
                        <span className="font-bold text-primary-foreground text-lg">
                            {appName ? appName[0].toUpperCase() : "R"}
                        </span>
                    </div>
                )}
                {appName && (
                    <div className="min-w-0">
                        <h1 className="text-xl font-bold tracking-tight text-foreground truncate">{appName}</h1>
                        {slogan ? (
                            <p className="text-xs text-muted-foreground truncate mt-0.5">{slogan}</p>
                        ) : null}
                    </div>
                )}
            </Link>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto px-3 pb-5">
            <SidebarNav />
        </div>
    </div>);
}
