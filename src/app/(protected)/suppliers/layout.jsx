"use client";
import { OwnerModuleGate } from "@/app/Components/owner-payouts/OwnerModuleGate";

// Every page under this folder is only available while owner management is switched on in Settings.
export default function Layout({ children }) {
    return <OwnerModuleGate>{children}</OwnerModuleGate>;
}
