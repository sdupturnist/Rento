"use client";
import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/app/Components/ui/tabs";
import { NationalitiesManager } from "./NationalitiesManager";
import { LabourDocumentTypesManager } from "./LabourDocumentTypesManager";

export function LabourMasterConfig({ initialTab, onTabChange }) {
    const [mode, setMode] = useState(null);

    useEffect(() => {
        fetch("/api/settings/master/labour-settings")
            .then((r) => r.json())
            .then((d) => setMode(d.labourMode === "PERSON" ? "PERSON" : "QUANTITY"))
            .catch(() => {});
    }, []);

    return (
        <div className="space-y-6">
            <div>
                <h3 className="text-lg font-medium">Labour Master Configuration</h3>
                <p className="text-sm text-muted-foreground">
                    Manage master data for labourers: nationalities and document types.
                </p>
            </div>

            {mode === "QUANTITY" && (
                <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-900/10 dark:text-amber-200">
                    These settings are used in Person mode only. Labour is currently in Quantity mode
                    (change it under Settings → Labour).
                </div>
            )}

            <Tabs value={initialTab || "nationalities"} onValueChange={onTabChange} className="w-full">
                <TabsList className="grid grid-cols-2 w-full mb-4">
                    <TabsTrigger value="nationalities">Nationalities</TabsTrigger>
                    <TabsTrigger value="documents">Document Types</TabsTrigger>
                </TabsList>

                <TabsContent value="nationalities" className="mt-0 space-y-4">
                    <Card className="border-border bg-card shadow-xs rounded-xl overflow-hidden">
                        <CardHeader>
                            <CardTitle>Nationalities</CardTitle>
                            <CardDescription>
                                Shared list, also used by operator profiles.
                            </CardDescription>
                        </CardHeader>
                        <CardContent>
                            <NationalitiesManager />
                        </CardContent>
                    </Card>
                </TabsContent>

                <TabsContent value="documents" className="mt-0 space-y-4">
                    <Card className="border-border bg-card shadow-xs rounded-xl overflow-hidden">
                        <CardHeader>
                            <CardTitle>Document Types</CardTitle>
                            <CardDescription>
                                Define documents that can be attached to labourers (e.g., Passport, Visa, Labour Card).
                            </CardDescription>
                        </CardHeader>
                        <CardContent>
                            <LabourDocumentTypesManager />
                        </CardContent>
                    </Card>
                </TabsContent>
            </Tabs>
        </div>
    );
}
